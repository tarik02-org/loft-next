// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { pendingInstructionsOf } from "../src/agent/instructionsSince.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import { History } from "../src/history/History.ts";
import { pending, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { makeGateway, profile, provide, startWith } from "./support/kits/modelKit.ts";
import { quiet, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, texts } from "./support/plain.ts";
import { configure, saveSettings, saveZone } from "./support/saidSettings.ts";
import { linkTo } from "./support/threads.ts";

layer(LoftThatStops(), { excludeTestServices: true, timeout: "2 minutes" })((it) => {
  it.effect(
    "delivers updated instructions in <context> when edited, added, or cleared at any level without mutating the initial prompt",
    () =>
      onServer(
        Effect.gen(function* () {
          const catalog = yield* Catalog;
          const projects = yield* Projects;
          const gateway = yield* makeGateway;
          const originalGlobal = yield* catalog.settings;
          const z = yield* zone;
          const parent = yield* projects.make({ name: "Parent", parentId: null, zoneId: z.id, settings: {} });
          const child = yield* projects.make({ name: "Child", parentId: parent.id, settings: {} });

          yield* configure(child.id, { settings: { instructions: "Use tabs." } });

          const { id } = yield* startWith(gateway.model, "first", { projectId: child.id });
          const firstPrompt = yield* gateway.lastPrompt;
          const firstMessage = yield* gateway.lastMessage;

          // Turn 1: initial instructions are in the system prompt, not duplicated in <context>.
          expect(firstPrompt).toContain("Use tabs.");
          expect(firstMessage).toBe("first");

          // Turn 2 with no changes: no duplicate delivery and prompt stays identical.
          yield* say(id, "second");
          expect(yield* gateway.lastPrompt).toBe(firstPrompt);
          expect(yield* gateway.lastMessage).toBe("second");

          // Edit project instructions -> delivered once in <context>, prompt unchanged.
          yield* configure(child.id, { settings: { instructions: "Use spaces." } });
          yield* say(id, "third");
          const afterProjectEdit = yield* gateway.lastMessage;
          expect(yield* gateway.lastPrompt).toBe(firstPrompt);
          expect(afterProjectEdit).toContain("<context>");
          expect(afterProjectEdit).toContain("# Instructions");
          expect(afterProjectEdit).toContain("Use spaces.");
          expect(afterProjectEdit).not.toContain("Use tabs.");

          // Next turn with no change: no duplicate delivery.
          yield* say(id, "fourth");
          expect(yield* gateway.lastMessage).toBe("fourth");

          // Add ancestor project instructions -> delivered in widest-first order.
          yield* configure(parent.id, { settings: { instructions: "Keep commits small." } });
          yield* say(id, "fifth");
          const afterParentAdd = yield* gateway.lastMessage;
          expect(yield* gateway.lastPrompt).toBe(firstPrompt);
          expect(afterParentAdd).toContain("<context>");
          expect(afterParentAdd).toContain("Keep commits small.");
          expect(afterParentAdd).toContain("Use spaces.");
          expect(afterParentAdd.indexOf("Keep commits small.")).toBeLessThan(afterParentAdd.indexOf("Use spaces."));

          // Add zone instructions -> delivered with zone before parent before child.
          yield* saveZone(z.id, { name: z.name, settings: { instructions: "Write in English." } });
          yield* say(id, "sixth");
          const afterZoneAdd = yield* gateway.lastMessage;
          expect(yield* gateway.lastPrompt).toBe(firstPrompt);
          expect(afterZoneAdd).toContain("Write in English.");
          expect(afterZoneAdd.indexOf("Write in English.")).toBeLessThan(afterZoneAdd.indexOf("Keep commits small."));

          // Add global instructions -> delivered with global first.
          yield* saveSettings({ ...originalGlobal, instructions: "Be honest." });
          yield* say(id, "seventh");
          const afterGlobalAdd = yield* gateway.lastMessage;
          expect(yield* gateway.lastPrompt).toBe(firstPrompt);
          expect(afterGlobalAdd).toContain("Be honest.");
          expect(afterGlobalAdd.indexOf("Be honest.")).toBeLessThan(afterGlobalAdd.indexOf("Write in English."));

          // Clear all instructions -> delivers clear notice once, not repeated.
          yield* saveSettings(originalGlobal);
          yield* saveZone(z.id, { name: z.name, settings: {} });
          yield* configure(parent.id, { settings: {} });
          yield* configure(child.id, { settings: {} });

          yield* say(id, "eighth");
          const afterClear = yield* gateway.lastMessage;
          expect(yield* gateway.lastPrompt).toBe(firstPrompt);
          expect(afterClear).toContain("<context>");
          expect(afterClear).toContain("# Instructions");
          expect(afterClear).toContain("no custom instructions");

          yield* say(id, "ninth");
          expect(yield* gateway.lastMessage).toBe("ninth");
        }),
      ),
  );

  it.effect("delivers updated instructions when a project moves to another parent or zone, including descendants", () =>
    onServer(
      Effect.gen(function* () {
        const projects = yield* Projects;
        const threads = yield* Threads;
        const gateway = yield* makeGateway;
        const zoneA = yield* zone;
        const zoneB = yield* zone;

        yield* saveZone(zoneA.id, { name: zoneA.name, settings: { instructions: "Zone A rule." } });
        yield* saveZone(zoneB.id, { name: zoneB.name, settings: { instructions: "Zone B rule." } });

        const parentA = yield* projects.make({ name: "Parent A", parentId: null, zoneId: zoneA.id, settings: {} });
        const parentB = yield* projects.make({ name: "Parent B", parentId: null, zoneId: zoneA.id, settings: {} });
        const child = yield* projects.make({ name: "Child", parentId: parentA.id, settings: {} });
        const grandchild = yield* projects.make({ name: "Grandchild", parentId: child.id, settings: {} });

        yield* configure(parentA.id, { settings: { instructions: "Parent A rule." } });
        yield* configure(parentB.id, { settings: { instructions: "Parent B rule." } });
        yield* configure(child.id, { settings: { instructions: "Child rule." } });

        const childThread = yield* startWith(gateway.model, "hello child", { projectId: child.id });
        const grandchildThread = yield* startWith(gateway.model, "hello grandchild", { projectId: grandchild.id });
        const grandchildInitialPrompt = yield* gateway.lastPrompt;

        // Move Child from Parent A to Parent B -> idle threads stay idle.
        yield* projects.move(child.id, parentB.id);
        expect((yield* threads.get(childThread.id)).state).toBe("idle");
        expect((yield* threads.get(grandchildThread.id)).state).toBe("idle");

        yield* say(childThread.id, "after parent move");
        const childAfterMove = yield* gateway.lastMessage;
        expect(childAfterMove).toContain("<context>");
        expect(childAfterMove).toContain("Parent B rule.");
        expect(childAfterMove).toContain("Child rule.");
        expect(childAfterMove).not.toContain("Parent A rule.");

        yield* say(grandchildThread.id, "after parent move");
        const grandchildAfterMove = yield* gateway.lastMessage;
        expect(grandchildAfterMove).toContain("<context>");
        expect(grandchildAfterMove).toContain("Parent B rule.");
        expect(grandchildAfterMove).toContain("Child rule.");
        expect(grandchildAfterMove).not.toContain("Parent A rule.");

        // Next turn on Child has no duplicate.
        yield* say(childThread.id, "steady");
        expect(yield* gateway.lastMessage).toBe("steady");

        // Move Parent B to Zone B -> both Child and Grandchild receive Zone B rule without mutating prompt.
        yield* projects.enter(parentB.id, zoneB.id);

        yield* say(grandchildThread.id, "after zone move");
        const grandchildAfterZone = yield* gateway.lastMessage;
        expect(grandchildAfterZone).toContain("<context>");
        expect(grandchildAfterZone).toContain("Zone B rule.");
        expect(grandchildAfterZone).not.toContain("Zone A rule.");
        // Zone change does not alter the project path line either, so system prompt matches initial prompt?
        // (Parent move updated loft/project, so just verify prompt doesn't contain Zone B rule.)
        expect(yield* gateway.lastPrompt).not.toContain("Zone B rule.");
        expect(grandchildInitialPrompt).toContain("Zone A rule.");

        yield* say(grandchildThread.id, "steady again");
        expect(yield* gateway.lastMessage).toBe("steady again");
      }),
    ),
  );

  it.effect("survives server restarts without dropping or duplicating instruction updates", () =>
    Effect.gen(function* () {
      const demo = yield* onServer(
        Effect.gen(function* () {
          const z = yield* zone;
          const project = yield* (yield* Projects).make({
            name: "Demo Restart",
            parentId: null,
            zoneId: z.id,
            settings: {},
          });
          yield* configure(project.id, { settings: { instructions: "Rule v1." } });
          const created = yield* thread([], project.id);
          const first = texts(yield* say(created.id, "?")).at(-1) ?? "";
          expect(first).not.toContain("Rule v1.");
          return { id: created.id, projectId: project.id };
        }),
      );

      yield* restart();

      yield* onServer(
        Effect.gen(function* () {
          yield* configure(demo.projectId, { settings: { instructions: "Rule v2." } });
          const second = texts(yield* say(demo.id, "?")).at(-1) ?? "";
          expect(second).toContain("Rule v2.");
          const occurrences = second.split("Rule v2.").length - 1;
          expect(occurrences).toBe(1);
        }),
      );

      yield* restart();

      yield* onServer(
        Effect.gen(function* () {
          const third = texts(yield* say(demo.id, "?")).at(-1) ?? "";
          // Demo echo replays all messages in the session; Rule v2. must still appear only once (no duplicate).
          const occurrences = third.split("Rule v2.").length - 1;
          expect(occurrences).toBe(1);
        }),
      );
    }),
  );

  it.effect("re-delivers after stop before read, edit, and compaction", () =>
    onServer(
      Effect.gen(function* () {
        const z = yield* zone;
        const projects = yield* Projects;
        const threads = yield* Threads;
        const runner = yield* AgentRunner;
        const project = yield* projects.make({ name: "Resilient", parentId: null, zoneId: z.id, settings: {} });

        yield* configure(project.id, { settings: { instructions: "Rule 1." } });
        const { id } = yield* thread([], project.id);
        yield* say(id, "?");

        // Stop before the agent takes the message carrying Rule 2.
        const handedOver = pending(yield* ThreadInbox, id).pipe(
          waitUntil("the message to be handed over", (all) => all.length === 0),
        );
        yield* start(id, `= ${"Working. ".repeat(1000)}`);
        yield* handedOver;
        yield* configure(project.id, { settings: { instructions: "Rule 2." } });
        yield* start(id, "And this?");
        yield* handedOver;
        yield* runner.stop(id);
        const { held } = yield* threads.get(id).pipe(waitUntil("its end", ({ state }) => state !== "running"));
        expect(held).toBe(1);

        const afterStop = texts(yield* say(id, "?")).at(-1) ?? "";
        expect(afterStop.split("Rule 2.").length - 1).toBe(1);

        // Edit the turn that delivered Rule 3 -> Rule 3 is delivered again on the edited turn, once.
        yield* configure(project.id, { settings: { instructions: "Rule 3." } });
        const read = yield* say(id, "?");
        expect((texts(read).at(-1) ?? "").split("Rule 3.").length - 1).toBe(1);
        const position = read.find(({ content }) => content._tag === "User")?.position ?? 0;
        yield* threads.edit(id, { position, message: { text: "?", attachmentIds: [] } });
        yield* runner.wake(id);
        const edited = yield* quiet(id, 0);
        expect((texts(edited).at(-1) ?? "").split("Rule 3.").length - 1).toBe(1);

        // Next turn has no duplicate of Rule 3.
        const afterEdit = texts(yield* say(id, "?")).at(-1) ?? "";
        expect(afterEdit.split("Rule 3.").length - 1).toBe(1);

        // Editing a message that delivered Rule B keeps Rule A in the forked system prompt and sends Rule B once in <context>.
        const gateway = yield* makeGateway;
        const forkProject = yield* projects.make({ name: "Forked", parentId: null, zoneId: z.id, settings: {} });
        yield* configure(forkProject.id, { settings: { instructions: "Rule A." } });
        const forked = yield* startWith(gateway.model, "first", { projectId: forkProject.id });
        const initialPrompt = yield* gateway.lastPrompt;
        expect(initialPrompt).toContain("Rule A.");
        expect(initialPrompt).toContain("replaces the custom instructions below");

        yield* configure(forkProject.id, { settings: { instructions: "Rule B." } });
        const secondTurn = yield* say(forked.id, "second");
        expect(yield* gateway.lastPrompt).toBe(initialPrompt);
        expect(yield* gateway.lastMessage).toContain("Rule B.");

        const secondPos = secondTurn.find(({ content }) => content._tag === "User")?.position ?? 0;
        yield* threads.edit(forked.id, { position: secondPos, message: { text: "second edited", attachmentIds: [] } });
        yield* runner.wake(forked.id);
        yield* quiet(forked.id, 0);

        const editedPrompt = yield* gateway.lastPrompt;
        const editedMessage = yield* gateway.lastMessage;
        expect(editedPrompt).toBe(initialPrompt);
        expect(editedPrompt).toContain("Rule A.");
        expect(editedPrompt).not.toContain("Rule B.");
        expect(editedMessage).toContain("<context>");
        expect(editedMessage.split("Rule B.").length - 1).toBe(1);

        yield* say(forked.id, "third");
        expect(yield* gateway.lastPrompt).toBe(initialPrompt);
        expect(yield* gateway.lastMessage).toBe("third");

        // Compaction: when the <context> update was summed up, re-deliver because the system prompt still has Rule 1.
        const { model, apis } = yield* provide({ "claude-s": { window: 200_000 } });
        const { id: chosen } = yield* profile({ model: model("claude-s"), options: { keepRecentTokens: 100 } });
        const compactedProject = yield* projects.make({
          name: "Compacted",
          parentId: null,
          zoneId: z.id,
          settings: {},
        });
        yield* configure(compactedProject.id, { settings: { instructions: "Original rule." } });
        const long = "a long story ".repeat(400);
        const compactThread = yield* startWith({ profile: chosen }, long, { projectId: compactedProject.id });

        yield* configure(compactedProject.id, { settings: { instructions: "Updated after start." } });
        yield* say(compactThread.id, long);
        yield* say(compactThread.id, "recent turn");
        yield* runner.compact(compactThread.id);
        yield* say(compactThread.id, "after compaction");
        const afterCompactBody = JSON.stringify(apis.asked.at(-1)?.body ?? "");
        expect(afterCompactBody).toContain("Updated after start.");

        yield* say(compactThread.id, "second after compaction");
        const secondAfterCompactMessages = JSON.stringify(
          (apis.asked.at(-1)?.body as { readonly messages?: ReadonlyArray<unknown> } | undefined)?.messages?.at(-1) ??
            "",
        );
        expect(secondAfterCompactMessages).not.toContain("Updated after start.");
      }),
    ),
  );

  it.effect(
    "tracks pending instructions across edits, reverts, project moves, delivery, stops, and compaction, and records delivered timeline notes",
    () =>
      onServer(
        Effect.gen(function* () {
          const projects = yield* Projects;
          const threads = yield* Threads;
          const history = yield* History;
          const runner = yield* AgentRunner;
          const gateway = yield* makeGateway;
          const z = yield* zone;

          const parentA = yield* projects.make({ name: "Parent A", parentId: null, zoneId: z.id, settings: {} });
          const parentB = yield* projects.make({ name: "Parent B", parentId: null, zoneId: z.id, settings: {} });
          const child = yield* projects.make({ name: "Child", parentId: parentA.id, settings: {} });

          yield* configure(parentA.id, { settings: { instructions: "Parent A rule." } });
          yield* configure(parentB.id, { settings: { instructions: "Parent B rule." } });
          yield* configure(child.id, { settings: { instructions: "Use tabs." } });

          const instructionNotes = (id: typeof created.id) =>
            Effect.map(history.itemsAfter(id, 0), (items) =>
              items.flatMap(({ content }) => (content._tag === "Instructions" ? [content] : [])),
            );

          // Initial turn: instructions are in the system prompt -> nothing pending, no delivered timeline note.
          const created = yield* startWith(gateway.model, "first", { projectId: child.id });
          expect(yield* pendingInstructionsOf(created.id)).toBeNull();
          expect(yield* instructionNotes(created.id)).toEqual([]);

          // Unchanged turn: still nothing pending and still zero timeline notes.
          yield* say(created.id, "second");
          expect(yield* pendingInstructionsOf(created.id)).toBeNull();
          expect(yield* instructionNotes(created.id)).toEqual([]);

          // Edit project instructions -> pending appears; revert back -> pending disappears automatically.
          yield* configure(child.id, { settings: { instructions: "Use spaces." } });
          const afterEdit = yield* pendingInstructionsOf(created.id);
          expect(afterEdit).not.toBeNull();
          expect(afterEdit?.cleared).toBe(false);
          expect(afterEdit?.text).toContain("Use spaces.");

          yield* configure(child.id, { settings: { instructions: "Use tabs." } });
          expect(yield* pendingInstructionsOf(created.id)).toBeNull();

          // Move project to Parent B -> pending appears; next turn delivers and records one timeline note.
          yield* projects.move(child.id, parentB.id);
          const afterMove = yield* pendingInstructionsOf(created.id);
          expect(afterMove).not.toBeNull();
          expect(afterMove?.cleared).toBe(false);
          expect(afterMove?.text).toContain("Parent B rule.");

          yield* say(created.id, "after move");
          expect(yield* pendingInstructionsOf(created.id)).toBeNull();
          const notesAfterMove = yield* instructionNotes(created.id);
          expect(notesAfterMove).toHaveLength(1);
          expect(notesAfterMove[0]?.cleared).toBeUndefined();
          expect(notesAfterMove[0]?.text).toContain("Parent B rule.");
          expect(notesAfterMove[0]?.text).toContain("Use tabs.");
          // It stands before the message in the thread, as the agent has it.
          const said = yield* history.itemsAfter(created.id, 0);
          const moved = said.findLast(({ content }) => content._tag === "User");
          expect(said[said.findIndex((item) => item === moved) - 1]?.content._tag).toBe("Instructions");
          const heard = yield* gateway.lastMessage;
          expect(heard.indexOf("Parent B rule.")).toBeGreaterThan(-1);
          expect(heard.indexOf("Parent B rule.")).toBeLessThan(heard.indexOf("after move"));

          // Another version of the message has it once, and not also from the one that was left.
          yield* threads.edit(created.id, {
            position: moved?.position ?? 0,
            message: { text: "after move, again", attachmentIds: [] },
          });
          yield* runner.wake(created.id);
          yield* quiet(created.id, 0);
          expect(yield* instructionNotes(created.id)).toHaveLength(1);

          // So it is where a note that woke nobody went with the message: the engine has lost both.
          const noted = yield* projects.make({ name: "Noted", parentId: null, zoneId: z.id, settings: {} });
          const asker = yield* thread([], noted.id);
          const other = yield* thread([], noted.id);
          yield* say(other.id, "?");
          yield* say(asker.id, call("tell_thread", { thread: linkTo(other.id), message: "High tide", wake: false }));
          yield* configure(noted.id, { settings: { instructions: "Use a map." } });
          const together = (yield* say(other.id, "Plan the crossing")).filter(({ content }) => content._tag === "User");
          yield* threads.edit(other.id, {
            position: together.at(-1)?.position ?? 0,
            message: { text: "?", attachmentIds: [] },
          });
          yield* runner.wake(other.id);
          const again = texts(yield* quiet(other.id, 0)).at(-1) ?? "";
          expect(again.split("Use a map.").length - 1).toBe(1);
          expect(yield* instructionNotes(other.id)).toHaveLength(1);

          // Clear all instructions -> pending has cleared: true; next turn delivers a cleared note.
          yield* configure(parentB.id, { settings: {} });
          yield* configure(child.id, { settings: {} });
          const afterClear = yield* pendingInstructionsOf(created.id);
          expect(afterClear).not.toBeNull();
          expect(afterClear?.cleared).toBe(true);
          expect(afterClear?.text).toContain("no custom instructions");

          yield* say(created.id, "after clear");
          expect(yield* pendingInstructionsOf(created.id)).toBeNull();
          const notesAfterClear = yield* instructionNotes(created.id);
          expect(notesAfterClear).toHaveLength(2);
          expect(notesAfterClear[1]?.cleared).toBe(true);
          expect(notesAfterClear[1]?.text).toContain("no custom instructions");

          // Stop before the agent takes the message carrying a new rule -> pending remains and no false note is recorded.
          const stopProject = yield* projects.make({ name: "Stop Check", parentId: null, zoneId: z.id, settings: {} });
          yield* configure(stopProject.id, { settings: { instructions: "Rule 1." } });
          const stopThread = yield* thread([], stopProject.id);
          yield* say(stopThread.id, "?");
          expect(yield* pendingInstructionsOf(stopThread.id)).toBeNull();

          const handedOver = pending(yield* ThreadInbox, stopThread.id).pipe(
            waitUntil("the message to be handed over", (all) => all.length === 0),
          );
          yield* start(stopThread.id, `= ${"Working. ".repeat(1000)}`);
          yield* handedOver;
          yield* configure(stopProject.id, { settings: { instructions: "Rule 2." } });
          yield* start(stopThread.id, "And this?");
          yield* handedOver;
          // The engine has it, and the agent not yet.
          const waiting = yield* threads.waiting(stopThread.id);
          const onItsWay = yield* pendingInstructionsOf(stopThread.id);
          expect(onItsWay?.text).toContain("Rule 2.");
          expect(onItsWay?.carrier).toBeDefined();
          expect(onItsWay?.carrier).toBe(waiting.at(-1)?.id);
          yield* runner.stop(stopThread.id);
          yield* threads.get(stopThread.id).pipe(waitUntil("its end", ({ state }) => state !== "running"));

          const afterStop = yield* pendingInstructionsOf(stopThread.id);
          expect(afterStop?.text).toContain("Rule 2.");
          // It goes before the next one.
          expect(afterStop?.carrier).toBe(onItsWay?.carrier);
          expect(yield* instructionNotes(stopThread.id)).toEqual([]);

          yield* say(stopThread.id, "?");
          expect(yield* pendingInstructionsOf(stopThread.id)).toBeNull();
          const stopNotes = yield* instructionNotes(stopThread.id);
          expect(stopNotes).toHaveLength(1);
          expect(stopNotes[0]?.text).toContain("Rule 2.");
        }),
      ),
  );
});
