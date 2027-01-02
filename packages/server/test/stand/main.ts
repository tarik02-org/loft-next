/* oxlint-disable loft/tests-wait -- No test: it lets real servers work in real time, and what takes too long is what it looks for. */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";

import { pluginFile, TIDES } from "../support/kits/pluginFiles.ts";
import { faultsOf } from "./faults.ts";
import { makePair } from "./pair.ts";
import type { Pair } from "./pair.ts";
import { JOBS, makeWork } from "./work.ts";
import type { JobName } from "./work.ts";

/** So much of each is done at once: enough that both servers have some of it. */
const AT_ONCE: Readonly<Record<JobName, number>> = {
  chat: 4,
  command: 3,
  steps: 3,
  subagents: 2,
  answer: 4,
  question: 2,
  automation: 4,
  terminal: 2,
  upload: 2,
  signIn: 1,
};
/** What takes longer hangs. */
const LONGEST = "150 seconds";

/** So long all goes on once commands may come to their end, before it happens: some are between two steps then. */
const AHEAD_MS = 1500;
const isLast = (name: JobName) => name === "answer" || name === "automation";

const memoryOf = Effect.fnUntraced(function* ({ a, b }: Pair) {
  const [first, second] = [yield* a.node.memory(), yield* b.node.memory()];
  return `a ${first.join("+")} MB, b ${second.join("+")} MB`;
});

/** What the machine has worked, and what its host has given to others meanwhile: with much of that, times say little. */
const processor = Effect.gen(function* () {
  const [line = ""] = (yield* (yield* FileSystem.FileSystem).readFileString("/proc/stat")).split("\n");
  const [user = 0, nice = 0, system = 0, , , , , stolen = 0] = line.split(/\s+/).slice(1).map(Number);
  return { worked: user + nice + system, stolen };
});

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const out = yield* Config.String("LOFT_STAND_DIR").pipe(Config.withDefault("/tmp/loft-stand-last"));
  yield* fs.makeDirectory(out, { recursive: true });
  const pair = yield* makePair(yield* Config.URL("LOFT_TEST_DATABASE_URL"));
  const { a, b, person } = pair;
  const work = yield* makeWork(pair);
  yield* Console.log(`Both servers run: ${yield* memoryOf(pair)}, the stand ${process.memoryUsage.rss() >> 20} MB`);

  yield* work.addPasskey;
  const { hash } = yield* person.loft["plugins.open"]({ file: yield* pluginFile() });
  yield* person.loft["plugins.take"]({ build: hash });
  // The first command brings what Loft needs on the machine.
  yield* work.newRound();
  yield* work.happens;
  yield* Effect.scoped(Effect.flatMap(work.jobs.command, ({ finish }) => finish));

  const begin = (name: JobName, nth: number) =>
    work.jobs[name].pipe(
      Effect.timeout(LONGEST),
      Effect.exit,
      Effect.map((begun) => ({ name: `${name} ${nth + 1}`, begun })),
    );

  const beginAll = (names: ReadonlyArray<JobName>) =>
    Effect.forEach(
      names.flatMap((one) => Array.from({ length: AT_ONCE[one] }, (_, nth) => ({ one, nth }))),
      ({ one, nth }) => begin(one, nth),
      { concurrency: "unbounded" },
    );

  const round = Effect.fnUntraced(function* (name: string, fault: Effect.Effect<unknown>) {
    yield* work.newRound();
    const [logA, logB] = [a.node.log().length, b.node.log().length];
    const before = yield* processor;
    // What goes on by itself begins last, or it would be over before all others have begun.
    const waiting = yield* beginAll(JOBS.filter((one) => !isLast(one)));
    const begun = [...waiting, ...(yield* beginAll(JOBS.filter(isLast)))];
    const shares = yield* work.shares;
    yield* shares.length === 2 ? Effect.void : work.find(`Only ${shares.length} servers were at work before it`);

    yield* work.happens;
    const at = Date.now() + AHEAD_MS;
    const since = () => `${Math.round((Date.now() - at) / 100) / 10} s`;
    const health: Array<string> = [];
    yield* pair.balancer.well.pipe(
      Effect.map((well) => [a, b].filter(({ node }) => well.includes(node.place)).map(({ node }) => node.name)),
      Effect.tap((well) =>
        Effect.sync(() => {
          const now = well.length === 0 ? "nobody" : well.join(" and ");
          if (health.at(-1)?.endsWith(`: ${now}`) !== true) {
            health.push(`${since()}: ${now}`);
          }
        }),
      ),
      Effect.repeat(Schedule.spaced("250 millis")),
      Effect.forkScoped,
    );
    const happening = yield* Effect.forkScoped(Effect.exit(Effect.delay(fault, AHEAD_MS)), {
      startImmediately: true,
    });
    const ends = yield* Effect.forEach(
      begun,
      ({ name: job, begun: one }) =>
        Exit.isFailure(one)
          ? Effect.as(work.find(`${job} did not begin: ${Cause.pretty(one.cause)}`), `${job}: did not begin`)
          : one.value.finish.pipe(
              Effect.timeout(LONGEST),
              Effect.matchCauseEffect({
                onFailure: (cause) => Effect.as(work.find(`${job}: ${Cause.pretty(cause)}`), "FAILED"),
                onSuccess: Effect.succeed,
              }),
              Effect.map((said) => `${job}: ${since()}${said === "" || said.startsWith(" ") ? "" : ", "}${said}`),
            ),
      { concurrency: "unbounded" },
    );
    const exit = yield* Fiber.join(happening);
    yield* Exit.isFailure(exit) ? work.find(`Not as it was: ${Cause.pretty(exit.cause)}`) : Effect.void;
    // For what was paused to do once more what it was at.
    yield* Effect.sleep("10 seconds");
    yield* Effect.andThen(work.verify, work.isEverywhere(TIDES)).pipe(
      Effect.timeout(LONGEST),
      Effect.catchCause((cause) => work.find(`It could not be looked at: ${Cause.pretty(cause)}`)),
    );

    const { worked, stolen } = yield* processor;
    const taken = Math.round((100 * (stolen - before.stolen)) / (worked + stolen - before.worked - before.stolen));
    const found = yield* Ref.get(work.findings);
    yield* Console.log(
      [
        `\n## ${name}`,
        `well: ${health.join(", ")}`,
        `threads at work before it: ${shares.join(" and ")}`,
        `${taken} % of the processor taken by others`,
        ...ends,
        yield* memoryOf(pair),
        ...found.map((one) => `!! ${one.split("\n    at ")[0]}`),
      ].join("\n"),
    );
    const said = `\n==== ${name}\n`;
    yield* fs.writeFileString(`${out}/a.log`, said + a.node.log().slice(logA), { flag: "a" });
    yield* fs.writeFileString(`${out}/b.log`, said + b.node.log().slice(logB), { flag: "a" });
    return found.length;
  }, Effect.scoped);

  const faults = Object.entries(faultsOf(pair));
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((name) => !faults.some(([own]) => own === name));
  if (unknown.length > 0) {
    return yield* Effect.die(new Error(`No such round: ${unknown.join(", ")}`));
  }
  // One may be named more than once.
  const rounds = wanted.length === 0 ? faults : wanted.flatMap((name) => faults.filter(([own]) => own === name));
  let count = 0;
  for (const [name, fault] of rounds) {
    count += yield* round(name, fault);
  }
  return yield* Console.log(
    `\n${count} findings. Between the servers: ${a.peer.carried()} and ${b.peer.carried()} bytes.`,
  );
});

NodeRuntime.runMain(program.pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Reactivity.layer))));
