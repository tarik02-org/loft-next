import type * as Semaphore from "effect/Semaphore";
import * as Effect from "effect/Effect";
import { WORKSPACE } from "@loft/domain/WorkspaceFile";
import type * as Tool from "@loft/engine/Tool";

import { fileTools } from "../environments/fileTools.ts";
import type { Images } from "../environments/fileTools.ts";
import { makeEventTools } from "../events/eventTools.ts";
import { keepingIn } from "../files/keeping.ts";
import type { ThreadMeta } from "../history/ThreadStore.ts";
import { makeFinishTool } from "./finishTool.ts";
import { makeGenerateImage } from "./generateImage.ts";
import type { makeFolderTool } from "../folders/folderTool.ts";
import type { Scripts } from "../scripts/Scripts.ts";
import { makeAddPlugin } from "./addPluginTool.ts";
import { makeAskPerson } from "./askPerson.ts";
import { makeBashTool } from "./bashTool.ts";
import { makeConnectServerTool } from "./connectServerTool.ts";
import type { ConnectedServers } from "./connectServerTool.ts";
import { makeChangeTool } from "./changeEnvironmentTool.ts";
import { makeCreateTool } from "./createEnvironmentTool.ts";
import { makeDocsTool } from "./docsTool.ts";
import { makeFileTools } from "./copyTools.ts";
import { makeGoesBy } from "./goesByTool.ts";
import { makeHandingOn } from "./handingOn.ts";
import { LeftCalls } from "./LeftCalls.ts";
import { makeLookTool } from "./lookTool.ts";
import { makeMentionTool } from "./mentionTool.ts";
import { Places } from "./Places.ts";
import { roleOf } from "./role.ts";
import type { Role } from "./role.ts";
import { makeRunBuild } from "./runBuildTool.ts";
import { sayTool } from "./sayTool.ts";
import { makeBeginOnce } from "./sending.ts";
import { makeSearchTools } from "./searchTools.ts";
import { makeFindSettings } from "./findSettings.ts";
import { makeProposeSetting } from "./proposeSetting.ts";
import { makeShowCredentials } from "./showCredentials.ts";
import { makeStartProject } from "./startProject.ts";
import { makeStartThread } from "./startThread.ts";
import { makeStopThread } from "./stopThread.ts";
import { Subagents } from "./Subagents.ts";
import { makeTellThread } from "./tellThread.ts";
import { makeTerminalTools } from "./terminalTools.ts";
import type { ThreadCredentials } from "./threadCredentials.ts";
import type { makeThreadEquipment } from "./threadEquipment.ts";
import type { makeThreadPlugins } from "./threadPlugins.ts";
import { makeTranscribe } from "./transcribeTool.ts";
import { makeWhatToStart } from "./whatToStart.ts";

type Made<Make extends (...options: never) => Effect.Effect<unknown, unknown, unknown>> = Effect.Success<
  ReturnType<Make>
>;

/** What a thread has besides, and its tools are made with. */
interface ToolParts {
  readonly slots: Semaphore.Semaphore;
  readonly thread: ThreadMeta;
  readonly scripts: Pick<Scripts, "tool">;
  readonly credentials: Pick<ThreadCredentials, "commitsFor" | "give" | "lend" | "tools">;
  readonly equipment: Pick<Made<typeof makeThreadEquipment>, "tool">;
  readonly folder: Pick<Made<typeof makeFolderTool>, "tool">;
  readonly plugins: Pick<Made<typeof makeThreadPlugins>, "insteadOfLogin" | "readMention">;
  readonly images: Images;
  readonly servers: ConnectedServers;
}

/** Whose agents have it. */
const FOR = {
  all: () => true,
  main: ({ isSubagent }: Role) => !isSubagent,
  starter: ({ canStart }: Role) => canStart,
  tasked: ({ canStart }: Role) => !canStart,
} as const;

const source = <E, R>(
  who: keyof typeof FOR,
  make: (parts: ToolParts) => Effect.Effect<ReadonlyArray<Tool.Tool>, E, R>,
) => ({ who, make });
const alone = <E, R>(who: keyof typeof FOR, make: (parts: ToolParts) => Effect.Effect<Tool.Tool, E, R>) =>
  source(who, (parts) => Effect.map(make(parts), (tool) => [tool]));

/**
 * Loft's own tools, in the order in which an agent has them. Another one is a line here, and nothing else has to know of
 * it: what it asks for is given by who opens the thread.
 */
const SOURCES = [
  alone("all", ({ scripts }) => Effect.succeed(scripts.tool)),
  alone("all", () => Effect.succeed(sayTool)),
  alone("all", ({ slots, thread: { id, projectId }, credentials: { give, commitsFor }, plugins: { insteadOfLogin } }) =>
    Effect.gen(function* () {
      const { named } = yield* Places;
      return makeBashTool({
        slots,
        placeOf: (at) => named(id, at),
        keep: yield* keepingIn(projectId),
        give,
        commitsFor,
        insteadOfLogin,
      });
    }),
  ),
  source("all", ({ thread: { id }, images }) =>
    Effect.gen(function* () {
      const { named } = yield* Places;
      return fileTools((at) => Effect.flatMap(named(id, at), ({ open }) => open), images, yield* makeBeginOnce(id));
    }),
  ),
  alone("all", ({ thread: { id } }) => Effect.map(Places, ({ named }) => makeLookTool((at) => named(id, at)))),
  source("all", ({ credentials }) => Effect.succeed(credentials.tools)),
  source("all", ({ thread }) =>
    Effect.flatMap(Places, ({ named }) => makeFileTools({ thread, place: (at) => named(thread.id, at) })),
  ),
  alone("all", ({ thread, plugins }) => makeMentionTool(thread, plugins.readMention)),
  alone("all", ({ thread: { id } }) =>
    Effect.flatMap(Places, ({ named }) => makeTranscribe({ threadId: id, place: (at) => named(id, at) })),
  ),
  source("all", ({ thread }) => makeSearchTools(thread)),
  alone("all", () => makeDocsTool()),
  alone("all", ({ thread }) => makeFindSettings(thread)),
  // What a subagent would have changed, the agent that it works for can propose.
  alone("main", ({ thread }) => makeProposeSetting(thread)),
  alone("all", ({ equipment }) => Effect.succeed(equipment.tool)),
  alone("all", ({ thread, credentials, servers }) =>
    makeConnectServerTool({ thread, lend: credentials.lend, servers }),
  ),
  alone("all", ({ thread }) => Effect.map(LeftCalls, ({ toolFor }) => toolFor(thread.id))),
  source("all", ({ thread }) => makeTerminalTools(thread.id)),
  alone("all", ({ folder }) => Effect.succeed(folder.tool)),
  alone("all", ({ thread }) => makeCreateTool(thread.id, thread.projectId)),
  alone("all", ({ thread }) => makeChangeTool(thread.id, thread.projectId)),
  // A subagent asks the agent that it works for, by what it answers.
  alone("main", ({ thread, images }) => makeAskPerson(thread, images)),
  // What a subagent shows is in a thread that nobody looks at.
  alone("main", ({ thread }) => makeShowCredentials(thread)),
  source("main", ({ thread }) =>
    Effect.gen(function* () {
      const whatToStart = yield* makeWhatToStart(thread.id, thread.projectId);
      const { forChild } = whatToStart;
      const { take } = yield* makeHandingOn(thread);
      return [whatToStart.tool, ...(yield* (yield* Subagents).tools(thread, { forChild, take }))];
    }),
  ),
  alone("main", ({ thread }) => Effect.flatMap(Subagents, (subagents) => makeStopThread(thread, subagents))),
  alone("all", ({ thread }) => makeGoesBy(thread)),
  alone("all", ({ thread }) => makeTellThread(thread)),
  source("starter", ({ thread }) =>
    Effect.gen(function* () {
      const { named } = yield* Places;
      const { forThread } = yield* makeWhatToStart(thread.id, thread.projectId);
      return [
        yield* makeStartProject({ thread, files: named(thread.id, WORKSPACE), forThread }),
        yield* makeStartThread(thread, { forThread }),
      ];
    }),
  ),
  // A subagent is done with its answer, which its parent gets once: nothing could come of waking it.
  source("main", ({ thread }) => makeEventTools(thread.id)),
  alone("tasked", ({ thread }) => makeFinishTool(thread)),
];

/** What it has besides while developer mode is on. */
const FOR_DEVELOPERS = [
  alone("main", ({ thread: { id } }) => makeRunBuild(id)),
  alone("main", ({ thread: { id } }) => makeAddPlugin(id)),
];

type ToolServices = Effect.Services<ReturnType<(typeof FOR_DEVELOPERS | typeof SOURCES)[number]["make"]>>;

/** Those that the agent of a thread has. */
export const makeThreadTools = Effect.fnUntraced(function* (parts: ToolParts) {
  const role = roleOf(parts.thread);
  const madeOf = (sources: typeof FOR_DEVELOPERS | typeof SOURCES) =>
    Effect.map(
      Effect.forEach(
        sources.filter(({ who }) => FOR[who](role)),
        ({ make }): Effect.Effect<ReadonlyArray<Tool.Tool>, never, ToolServices> => make(parts),
      ),
      (made) => made.flat(),
    );
  const { thread, images } = parts;
  const { named } = yield* Places;
  return {
    always: yield* madeOf(SOURCES),
    forDevelopers: yield* madeOf(FOR_DEVELOPERS),
    /** The agent has it while something makes images there. */
    image: yield* makeGenerateImage({ thread, images, place: (at) => named(thread.id, at) }),
  };
});
