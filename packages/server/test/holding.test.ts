import { levelNamed } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";
import type { OwnTool } from "@loft/domain/OwnTool";
import type { Answer } from "@loft/domain/Request";
import * as Tool from "@loft/engine/Tool";
import * as JsonText from "@loft/utils/JsonText";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Access } from "../src/access/Access.ts";
import { makeHolding } from "../src/agent/holding.ts";
import { Places } from "../src/agent/Places.ts";
import type { Place } from "../src/agent/Places.ts";
import { InSandbox } from "../src/agent/sandbox.ts";
import { Ceilings } from "../src/threads/Ceilings.ts";
import { makeAccessHere } from "./support/kits/accessHere.ts";
import { ofOwn } from "./support/policies.ts";

// What Loft's own tools ask leave for, before they do anything.

const readInput = Schema.decodeUnknownEffect(Schema.Json);
/** One that only tells with what it ran. */
const toolOf = (name: OwnTool | "kettle"): Tool.Tool => ({
  name,
  description: "",
  parameters: {},
  resumable: true,
  readOnly: false,
  run: (input) =>
    Effect.gen(function* () {
      const given = JsonText.of(yield* Effect.orDie(readInput(input)));
      return (yield* InSandbox) ? `in a sandbox ${given}` : given;
    }),
});

/** An agent on a level, with a machine of its project, and beside it the computer of the person. */
const working = Effect.fnUntraced(function* (level: LevelId) {
  const here = yield* makeAccessHere();
  const projectId = yield* here.project({ zoneId: yield* here.zone });
  const threadId = yield* here.thread(projectId, { isAtWork: true });
  yield* here.setLevel(levelNamed([], level));
  let main = "nimbus";
  const begun = new Set<string>();
  const placeOf = (name: string): Pick<Place, "begun" | "canBeUsed" | "isWholeComputer" | "name"> => ({
    name,
    isWholeComputer: name === "laptop",
    begun: (callId) => Effect.sync(() => begun.has(callId)),
    canBeUsed: name === "away" ? Effect.fail(new Tool.ToolFailure({ message: "It is turned off" })) : Effect.void,
  });
  const hold = yield* makeHolding(threadId).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(Access, here.access),
        Layer.succeed(Ceilings, here.ceilings),
        // SAFETY: that is all of a place that is looked at before a tool runs.
        Layer.mock(Places, { named: (_id, at = main) => Effect.sync(() => placeOf(at) as Place) }),
      ),
    ),
  );
  const run = (name: OwnTool | "kettle", input: Schema.Json) =>
    Effect.gen(function* () {
      const callId = yield* here.call;
      const call = { callId, inScript: false, output: () => undefined, resumes: () => false };
      return yield* hold(toolOf(name)).run(input, call);
    }).pipe(
      Effect.map(Tool.outputOf),
      Effect.catch((failure) => Effect.succeed(Tool.outputOf(failure))),
    );
  return {
    here,
    projectId,
    threadId,
    begun,
    run,
    mainIs: (name: string) => {
      main = name;
    },
    /** What the person is asked for it, who answers each time so, and what it comes to. */
    asking: Effect.fnUntraced(function* (
      name: OwnTool,
      input: Schema.Json,
      answers: ReadonlyArray<Answer>,
      meanwhile: Effect.Effect<void> = Effect.void,
    ) {
      const waiting = yield* Effect.forkChild(run(name, input), { startImmediately: true });
      const asked: Array<unknown> = [];
      for (const answer of answers) {
        const [request] = yield* here.asked(threadId);
        asked.push(request?.ask._tag === "Approval" ? request.ask.action : undefined);
        yield* meanwhile;
        yield* here.answer(request, answer);
      }
      return { asked, output: yield* Fiber.join(waiting) };
    }),
  };
});
const YES: Answer = { _tag: "Approved" };
const NO: Answer = { _tag: "Declined" };

it.effect("asks for what a tool does, where and to what, and runs none that the person declines", () =>
  Effect.gen(function* () {
    const { asking, run } = yield* working("ask");
    const asked = Effect.fnUntraced(function* (name: OwnTool, input: Schema.Json) {
      const { asked: actions, output } = yield* asking(name, input, [NO]);
      expect(output.text).toContain("declined");
      return actions[0];
    });
    const at = "nimbus";
    expect(yield* asked("bash", { command: "ls" })).toEqual({ kind: "command.run", target: at, detail: "ls" });
    // Whoever decides has to know that `rm` is another command there.
    expect(yield* asked("bash", { command: "rm a", shell: "pwsh" })).toMatchObject({ detail: "pwsh: rm a" });
    for (const name of ["write", "edit"] as const) {
      expect(yield* asked(name, { path: "a.txt" })).toEqual({ kind: "file.write", target: at, detail: "a.txt" });
    }
    expect(yield* asked("folder", { do: "remove", path: "~/port" })).toMatchObject({
      kind: "file.write",
      detail: "~/port",
    });
    // What only reads asks nobody there, and what asks by itself is not held here.
    for (const name of ["read", "save_attachment"] as const) {
      expect((yield* run(name, { path: "a.txt" })).text).toContain("a.txt");
    }
    expect((yield* run("look", { for: "files" })).text).toContain("files");
    expect((yield* run("start_thread", { title: "Pier", task: "Look" })).text).toContain("Pier");
    expect((yield* run("kettle", { command: "ls" })).text).toContain("ls");
  }),
);

it.effect("asks for the place that a call names, and not for the main one", () =>
  Effect.gen(function* () {
    const { asking } = yield* working("ask");
    const at = "cube";
    const calls: ReadonlyArray<readonly [OwnTool, Schema.Json]> = [
      ["bash", { at, command: "ls" }],
      ["write", { at, path: "a.txt" }],
      ["edit", { at, path: "a.txt" }],
      ["copy", { from: { at: "nimbus", path: "a" }, to: { at, path: "b" } }],
      ["folder", { at, do: "add", path: "~/port" }],
      ["folder", { at, do: "main", path: "~/port" }],
      ["folder", { at, do: "remove", path: "~/port" }],
    ];
    for (const [name, input] of calls) {
      const { asked, output } = yield* asking(name, input, [YES]);
      expect(asked).toMatchObject([{ target: at }]);
      expect(output.text).toBe(JsonText.of(input));
    }
  }),
);

it.effect("asks for a whole computer whatever is done there, and for both ends of a copy", () =>
  Effect.gen(function* () {
    const { asking, run } = yield* working("colleague");
    expect((yield* asking("read", { at: "laptop", path: "/etc/hosts" }, [NO])).asked).toEqual([
      { kind: "file.read", target: "laptop", detail: "/etc/hosts" },
    ]);
    const copy = { from: { at: "laptop", path: "a" }, to: { at: "nimbus", path: "b" } };
    const { asked, output } = yield* asking("copy", copy, [YES]);
    expect(asked).toEqual([{ kind: "file.read", target: "laptop", detail: "a" }]);
    expect(output.text).toContain("nimbus");
    const back = { from: copy.to, to: copy.from };
    expect((yield* asking("copy", back, [NO])).asked).toEqual([
      { kind: "file.write", target: "laptop", detail: "nimbus: b → laptop: a" },
    ]);
    expect((yield* run("bash", { command: "ls" })).text).toContain("ls");
  }),
);

it.effect("asks for each file that an image is to go by, and for nothing where there is none", () =>
  Effect.gen(function* () {
    const { asking, run } = yield* working("ask");
    const wish = { title: "Pier", prompt: "A pier" };
    expect((yield* run("generate_image", wish)).text).toBe(JsonText.of(wish));
    const references = [
      { at: "nimbus", path: "pier.png" },
      { at: "laptop", path: "/home/me/boat.png" },
    ];
    expect((yield* asking("generate_image", { ...wish, references }, [NO])).asked).toEqual([
      { kind: "file.read", target: "laptop", detail: "/home/me/boat.png" },
    ]);
    expect((yield* asking("transcribe", { at: "laptop", path: "/home/me/talk.mp3" }, [NO])).asked).toEqual([
      { kind: "file.read", target: "laptop", detail: "/home/me/talk.mp3" },
    ]);
  }),
);

it.effect("asks for each file that goes along with what an agent writes to another, and for nothing without one", () =>
  Effect.gen(function* () {
    const { asking, run } = yield* working("ask");
    const files = [
      { at: "nimbus", path: "plan.md" },
      { at: "laptop", path: "/home/me/keys.txt" },
    ];
    const calls: ReadonlyArray<readonly [OwnTool, Record<string, Schema.Json>]> = [
      ["tell_thread", { thread: "loft:thread/one", message: "Look" }],
      ["start_thread", { title: "Pier", task: "Look" }],
      ["finish", { status: "completed", answer: "Done" }],
    ];
    for (const [name, input] of calls) {
      expect((yield* run(name, input)).text).toBe(JsonText.of(input));
      expect((yield* asking(name, Object.assign({}, input, { files }), [NO])).asked).toEqual([
        { kind: "file.read", target: "laptop", detail: "/home/me/keys.txt" },
      ]);
    }
  }),
);

it.effect("does what was allowed where it was allowed, whatever the main environment is by then", () =>
  Effect.gen(function* () {
    const { asking, mainIs } = yield* working("ask");
    const { output } = yield* asking(
      "bash",
      { command: "ls" },
      [YES],
      Effect.sync(() => {
        mainIs("other");
      }),
    );
    expect(output.text).toBe(JsonText.of({ command: "ls", at: "nimbus" }));
    mainIs("nimbus");
    const folder = { do: "main", path: "~/port" };
    const { output: chosen } = yield* asking(
      "folder",
      folder,
      [YES],
      Effect.sync(() => {
        mainIs("other");
      }),
    );
    expect(chosen.text).toBe(JsonText.of({ ...folder, at: "nimbus" }));
  }),
);

it.effect("runs a command on Read where it leaves nothing behind, and nothing that changes files", () =>
  Effect.gen(function* () {
    const { run } = yield* working("read");
    expect((yield* run("bash", { command: "ls" })).text).toMatch(/^in a sandbox /);
    expect((yield* run("read", { path: "a.txt" })).text).not.toContain("sandbox");
    expect(yield* run("write", { path: "a.txt" })).toMatchObject({
      isRefused: true,
      text: expect.stringContaining("(Read only) does not allow this"),
    });
  }),
);

it.effect("runs nothing that does not say what it is about, but where all of that is free", () =>
  Effect.gen(function* () {
    const { here, run, threadId } = yield* working("full");
    const unclear = { command: 7 };
    expect((yield* run("bash", unclear)).text).toContain("7");
    for (const level of ["ask", "read"] as const) {
      yield* here.setLevel(levelNamed([], level));
      expect(yield* run("bash", unclear)).toMatchObject({ isRefused: true });
    }
    // Nor for somebody outside, whose level says less than that of the thread.
    yield* here.setLevel(levelNamed([], "full"));
    yield* here.isWrittenTo(threadId, yield* here.outsider([{ level: "ask", reach: { _tag: "Everywhere" } }]));
    expect(yield* run("bash", unclear)).toMatchObject({ isRefused: true });
  }),
);

it.effect("asks nobody for what cannot work, but for a command that has begun already", () =>
  Effect.gen(function* () {
    const { here, projectId, begun, asking, run, threadId } = yield* working("ask");
    expect((yield* run("bash", { at: "away", command: "ls" })).text).toBe("It is turned off");
    expect((yield* run("copy", { from: { at: "nimbus", path: "a" }, to: { at: "away", path: "b" } })).text).toBe(
      "It is turned off",
    );
    yield* here.asked(threadId, 0);
    // The next call, of a server that was started again.
    const last = yield* here.call;
    begun.add(last.replace(/\d+$/, (number) => `${Number(number) + 1}`));
    const { asked } = yield* asking("bash", { at: "away", command: "ls" }, [YES]);
    expect(asked).toMatchObject([{ target: "away" }]);
    yield* here.say({ _tag: "Project", projectId }, ofOwn("commands", "never", "nimbus"));
    expect((yield* run("bash", { command: "ls" })).text).toContain("settings do not allow this");
  }),
);
