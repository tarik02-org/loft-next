import { TokenId } from "./Auth.ts";
import { CallId } from "./CallId.ts";
import {
  BranchId,
  Cursor,
  EditMessage,
  ItemHead,
  Page,
  PartContent,
  OlderInProject,
  SendMessage,
  StartThread,
  Thread,
  ThreadId,
  ThreadVersions,
  UpdateThread,
  Window,
} from "./Thread.ts";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { ModelId } from "./Model.ts";
import { TurnLine } from "./TurnSlot.ts";
import { made } from "./newId.ts";
import { NotFound, Rejected } from "./error.ts";
import { Project, ProjectId } from "./Project.ts";
import { ThreadNews } from "./LivePiece.ts";
import { ThreadCard } from "./ThreadCard.ts";
import { Outline } from "./Outline.ts";
import { ShownFile } from "./ShownFile.ts";
import { ThreadWaits } from "./WaitsFor.ts";
import { SessionNeeded } from "./Secret.ts";
import { SplitPreview } from "./SplitPreview.ts";

/** How many heads can be asked for at once. */
const MOST_HEADS = 200;

const one = { threadId: ThreadId };

export class ThreadRpcs extends RpcGroup.make(
  /** Those at hand. `older` says which projects have others, `ofProject` and `some` answer with any. */
  Rpc.make("list", { success: Schema.Array(Thread) }),
  Rpc.make("older", { success: Schema.Array(OlderInProject) }),
  /** All threads of one but subagents, which `around` answers with. */
  Rpc.make("ofProject", { payload: { projectId: ProjectId }, success: Schema.Array(ThreadId) }),
  /** Those that one has to do with: what it is from, and what came of it. */
  Rpc.make("around", { payload: one, success: Schema.Array(ThreadId) }),
  /** These alone, as `changes.watch` names them. Those that are gone are left out. */
  Rpc.make("some", { payload: { threadIds: Schema.Array(ThreadId) }, success: Schema.Array(Thread) }),
  Rpc.make("start", {
    payload: { ...made, ...StartThread.fields },
    success: Thread,
    error: Schema.Union([NotFound, Rejected]),
  }),
  Rpc.make("update", {
    payload: { ...one, ...UpdateThread.fields },
    success: Thread,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /**
   * Takes the limit of somebody else off the turn that goes on, or puts it back. Only for somebody who is signed in: whoever
   * asks with a token may be the one who is limited.
   */
  Rpc.make("lift", {
    payload: { ...one, askerId: TokenId, isLifted: Schema.Boolean },
    error: Schema.Union([NotFound, Rejected, SessionNeeded]),
  }),
  Rpc.make("send", { payload: { ...made, ...one, message: SendMessage }, error: Schema.Union([NotFound, Rejected]) }),
  /** Stops the agent if it works. What came of the message before stays, as another version. */
  Rpc.make("edit", { payload: { ...made, ...one, ...EditMessage.fields }, error: Schema.Union([NotFound, Rejected]) }),
  Rpc.make("versions", { payload: one, success: ThreadVersions, error: NotFound }),
  /** Shows another version, by its branch. Stops the agent if it works. */
  Rpc.make("choose", { payload: { ...one, branchId: BranchId }, error: Schema.Union([NotFound, Rejected]) }),
  /** Shows a version that ends before the last summary, if nothing was said since: so its agent knows all of it again. */
  Rpc.make("goOnFromWhole", { payload: one, error: Schema.Union([NotFound, Rejected]) }),
  /** A thread beside this one that shows the same up to a position, or to the last thing that is done without one. */
  Rpc.make("fork", {
    payload: { ...made, ...one, position: Schema.optionalKey(Schema.Int) },
    success: Thread,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Makes it a project of its own, inside the one that it is in. Its history, its link and its place in a chat stay. */
  Rpc.make("makeProject", {
    payload: { ...made, ...one },
    success: Project,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** What that would mean, and why it cannot be. Nothing is done. */
  Rpc.make("previewProject", { payload: one, success: SplitPreview, error: NotFound }),
  Rpc.make("decideFailover", {
    payload: { id: ThreadId, pendingId: Schema.String, decision: Schema.Literals(["switch", "wait", "stop"]) },
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Why a turn waits to begin, and behind which others; nothing if it does not. */
  Rpc.make("line", { payload: one, success: Schema.NullOr(TurnLine), error: NotFound }),
  /** Has a turn begin that waits for others at its provider, past the limit. */
  Rpc.make("startNow", { payload: one, error: Schema.Union([NotFound, Rejected]) }),
  Rpc.make("stop", { payload: one, error: Schema.Union([NotFound, Rejected]) }),
  /** What a card shows of one that somebody only looks at. */
  Rpc.make("card", { payload: one, success: ThreadCard, error: NotFound }),
  /** What will wake threads by themselves, of all for which there is something. */
  Rpc.make("waits", { success: Schema.Array(ThreadWaits) }),
  /** Has the agent not get a message that it was stopped before. */
  Rpc.make("takeBack", {
    payload: { ...one, messageId: Schema.String },
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Has the recording of a message that waits written down once more, also with another model. */
  Rpc.make("writeAgain", {
    payload: { ...one, messageId: Schema.String, model: Schema.optionalKey(ModelId) },
    error: NotFound,
  }),
  /** Ends a call that the agent went on without. */
  Rpc.make("endCall", { payload: { ...one, callId: CallId }, error: NotFound }),
  /**
   * Has the agent go on where its last run failed or was stopped, without a message, or with those that it did not get. One
   * that waits for its turn begins at once, however many are at work.
   */
  Rpc.make("goOn", { payload: { ...made, ...one }, error: Schema.Union([NotFound, Rejected]) }),
  /** Wakes the agent at once for the events and messages that wait, as they came more often than the settings allow. */
  Rpc.make("wakeNow", { payload: one, error: NotFound }),
  Rpc.make("retryNow", { payload: { ...one, id: Schema.String }, error: NotFound }),
  /** Has the agent do so by itself, once, when the limit is reset that its last run ended at; or not any more. */
  Rpc.make("resumeAtReset", {
    payload: { ...one, isOn: Schema.Boolean },
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Sums the conversation up now, with what the person wants kept. Answers whether there was enough for that. */
  Rpc.make("compact", {
    payload: { ...one, keep: Schema.optionalKey(Schema.String) },
    success: Schema.Boolean,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** The turns before a position, back to `from` at least if it is given. The agent's work is in brief: `isBrief`. */
  Rpc.make("turns", {
    payload: { ...one, before: Schema.Int, from: Schema.optionalKey(Schema.Int) },
    success: Page,
    error: NotFound,
  }),
  /** What is around a position, before it or after it. The agent's work is in brief, as in `turns`. */
  Rpc.make("window", {
    payload: Schema.Union([
      Schema.Struct({ ...one, around: Schema.Int }),
      Schema.Struct({ ...one, before: Schema.Int }),
      Schema.Struct({ ...one, after: Schema.Int }),
    ]),
    success: Window,
    error: NotFound,
  }),
  /** All of the heads of these items, for those that came in brief. What the thread does not show is left out. */
  Rpc.make("heads", {
    payload: { ...one, positions: Schema.Array(Schema.Int).check(Schema.isMaxLength(MOST_HEADS)) },
    success: Schema.Array(ItemHead),
    error: NotFound,
  }),
  /** What is where in it: its messages, the last ones or those before a position. */
  Rpc.make("outline", {
    payload: { ...one, before: Schema.optionalKey(Schema.Int) },
    success: Outline,
    error: NotFound,
  }),
  /** All pictures and videos that it shows, in their order. */
  Rpc.make("media", { payload: one, success: Schema.Array(ShownFile), error: NotFound }),
  /** A long part of an item, by the path that its head names. */
  Rpc.make("content", {
    payload: { ...one, position: Schema.Int, path: Schema.String },
    success: PartContent,
    error: NotFound,
  }),
  /**
   * What is new after what somebody has, how the thread is now, then what follows. Without anything it begins with the
   * last turns in brief, back to `from` at least if it is given; what follows has
   * whole heads. `fromPieces` puts together what is live.
   */
  Rpc.make("events", {
    payload: {
      ...one,
      after: Schema.NullOr(Cursor),
      from: Schema.optionalKey(Schema.Int),
      /** Whether it may begin with the last turns too where more is new than these: `isAnew`. */
      mayBeginAnew: Schema.optionalKey(Schema.Boolean),
    },
    success: ThreadNews,
    error: NotFound,
    stream: true,
  }),
).prefix("threads.") {}
