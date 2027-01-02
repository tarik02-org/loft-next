import type { Environment } from "@loft/domain/Environment";
import type { Environments } from "@loft/plugin/server/Environments";
import * as Stream from "effect/Stream";
import * as Sink from "effect/Sink";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { ComputerLinks } from "../environments/ComputerLinks.ts";
import { closedBecause } from "../environments/door.ts";
import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { EnvironmentPorts } from "../environments/EnvironmentPorts.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { EnvironmentTerminals } from "../environments/EnvironmentTerminals.ts";
import { makeEnvironmentHttp } from "../environments/environmentHttp.ts";
import { LISTENING, isUnder, readListening } from "../environments/listening.ts";
import { MachineRecords } from "../environments/MachineRecords.ts";
import { whyOff } from "../environments/mayBeUsed.ts";
import { Machines } from "../machines/Machines.ts";
import { MachineTemplates } from "../machines/MachineTemplates.ts";
import { environmentMeant } from "../projects/environmentMeant.ts";
import { Projects } from "../projects/Projects.ts";
import { TerminalStore } from "../terminals/TerminalStore.ts";

/** What the script about ports may take, and print: there may be thousands of processes. */
const LOOKING = { cwd: "~", timeout: Duration.seconds(10), maxSize: 4_000_000 };

export const makePluginEnvironments = Effect.fn("makePluginEnvironments")(function* () {
  const catalog = yield* Catalog;
  const connections = yield* EnvironmentConnections;
  const programs = yield* EnvironmentPrograms;
  const ports = yield* EnvironmentPorts;
  const computers = yield* ComputerLinks;
  const remote = yield* EnvironmentTerminals;
  const terminals = yield* TerminalStore;
  const projects = yield* Projects;
  const records = yield* MachineRecords;
  const machines = yield* Machines;
  const templates = yield* MachineTemplates;
  const http = yield* makeEnvironmentHttp();
  const whyNoWay = Effect.fnUntraced(function* (environment: Environment) {
    if (environment.isTurnedOff === true) {
      return whyOff(environment);
    }
    switch (environment.target._tag) {
      case "Made":
        return closedBecause(environment, yield* records.get(environment.id))?.detail;
      case "Computer":
        return yield* Effect.matchEffect(computers.check(environment), {
          onFailure: ({ detail }) => Effect.succeed(detail),
          onSuccess: () => computers.whyNoWay(environment.id),
        });
      case "Local":
      case "Ssh":
        return undefined;
    }
  });
  return {
    get: catalog.environment,
    ofProject: (id, threadId) =>
      Effect.map(Effect.orDie(projects.equipped(id, threadId ?? "any")), (equipped) => ({
        main: environmentMeant(equipped, undefined),
        all: equipped.environments,
      })),
    inUseOnSettle: machines.inUseOnSettle,
    use: machines.use,
    wake: machines.wake,
    home: (environment) => Effect.map(connections.status(environment), ({ home }) => home),
    open: programs.open,
    connect: (environment, port) =>
      Effect.map(ports.connect(environment, port), ({ input, output }) => {
        const touch = machines.touch(environment);
        return {
          input: Sink.mapInputEffect(input, (bytes: Uint8Array) => Effect.as(touch, bytes)),
          output: Stream.tap(output, () => touch),
        };
      }),
    reach: ports.reach,
    ways: Effect.flatMap(catalog.environments, (all) =>
      Effect.forEach(
        all,
        (environment) =>
          Effect.map(whyNoWay(environment), (why) => ({
            environment,
            whyNot: why === undefined ? undefined : `${why.charAt(0).toUpperCase()}${why.slice(1)}`,
          })),
        { concurrency: 4 },
      ),
    ),
    http,
    listening: Effect.fn("Environments.listening")(function* (environment, projectId) {
      const text = yield* programs.print(environment, LISTENING, LOOKING).pipe(
        Effect.map((printed) => printed.text),
        Effect.catchTag("FileFailed", () => Effect.succeed("")),
      );
      const found = yield* remote.running(environment);
      const own = yield* Effect.orDie(terminals.ofProject(projectId));
      const read = readListening(text);
      const roots = new Set(
        own.flatMap(({ environmentId, keptId }) => {
          const pid = environmentId === environment.id && keptId !== null ? found.get(keptId)?.pid : undefined;
          return pid === undefined ? [] : [pid];
        }),
      );
      return read.listeners.map(({ port, program, pid }) => ({ port, program, isOwn: isUnder(read, pid, roots) }));
    }),
    madeBy: Effect.fn("Environments.madeBy")(function* (id) {
      const made = new Set((yield* records.alive).filter(({ spec }) => spec.provider === id).map((one) => one.id));
      return (yield* catalog.environments).filter((environment) => made.has(environment.id));
    }),
    templatesOf: (id) => Effect.map(templates.list, (all) => all.filter(({ provider }) => provider === id)),
  } satisfies Partial<Environments["Service"]>;
});
