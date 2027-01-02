import { TokenId } from "@loft/domain/Auth";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { AttachmentId } from "@loft/domain/Attachment";
import { CallId } from "@loft/domain/CallId";
import { replaceMentions } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { NotWritten } from "@loft/domain/speech";
import type { Project } from "@loft/domain/Project";
import { RequestId } from "@loft/domain/Request";
import type { Ask, Ending, Request } from "@loft/domain/Request";
import { BranchId } from "@loft/domain/Thread";
import type { ItemContent, MessagePlace, Thread, ThreadEvent, ThreadId, Turn, TurnState } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { calledOf } from "@loft/domain/Who";
import { NotFound, Rejected } from "@loft/domain/error";
import { asAgentWrites } from "@loft/domain/messageTags";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { passing, waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import * as Tool from "@loft/engine/Tool";
import { makeAdded } from "@loft/plugin/Opening";
import { Self } from "@loft/plugin/Self";
import { Caller } from "@loft/plugin/server/Caller";
import { People } from "@loft/plugin/server/People";
import { NotificationChannels } from "@loft/plugin/server/NotificationChannels";
import type { NotificationChannel } from "@loft/plugin/server/NotificationChannels";
import { Person } from "@loft/plugin/server/Person";
import type { PersonsMessage } from "@loft/plugin/server/Person";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { Projects } from "@loft/plugin/server/Projects";
import { Speech } from "@loft/plugin/server/Speech";
import type { SpokenThere } from "@loft/plugin/server/Speech";
import { Standing } from "@loft/plugin/server/Standing";
import { Threads } from "@loft/plugin/server/Threads";
import { Tools } from "@loft/plugin/server/Tools";
import type { PluginTools } from "@loft/plugin/server/Tools";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { Work } from "@loft/plugin/server/Work";
import type { Asking, Reported } from "@loft/plugin/server/Work";
import type * as ByteSource from "@loft/utils/ByteSource";
import type { ChatEvent } from "effect/chat/ChatEvent";
import * as ChatThread from "effect/chat/ChatThread";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";

import type { ConnectionId } from "../src/contract/Chat.ts";
import { Moved } from "../src/Moved.ts";
import type { ChatConnection } from "../src/contract/Connections.ts";
import { ChatStore } from "../src/server/ChatStore.ts";
import { ChatStoreTest } from "../src/server/ChatStoreTest.ts";
import { Chats, ChatsLive } from "../src/server/Chats.ts";
import { reportTools } from "../src/server/reportTools.ts";
import { ruleTools } from "../src/server/ruleTools.ts";
import { tools } from "../src/server/tools.ts";
import { makeQuay, ME, QUAY } from "../src/testing/quay.ts";
import type { Quay } from "../src/testing/quay.ts";

const noDatabase = (): never => {
  throw new Error("There is no database here");
};
const asMoved = Schema.decodeUnknownOption(Moved);
const openOnes = (all: ReadonlyArray<Request>) => all.filter(({ answer }) => answer === null);
const standingOf = Schema.decodeSync(Standing);
const CHAT = PluginId.make("chat");
export const HERE = ZoneId.make("00000000-0000-4000-8000-0000000000aa");
export const ELSEWHERE = ZoneId.make("00000000-0000-4000-8000-0000000000bb");

/** What comes to a thread, as Loft has it once it is before the agent. */
interface Coming {
  readonly key: string;
  readonly content: Extract<ItemContent, { readonly _tag: "User" }>;
  readonly place: MessagePlace | undefined;
  /** Who else than the person has a hand in it. */
  readonly by: string | undefined;
  readonly files: ReadonlyArray<AttachmentId>;
}
interface Talk {
  thread: Thread;
  readonly branchId: BranchId;
  turns: ReadonlyArray<Turn>;
  position: number;
  /** What waits for a turn of its own. */
  waiting: ReadonlyArray<Coming>;
  /** What the person has stopped the agent before, which goes with their next message. */
  held: ReadonlyArray<Coming>;
  /** What waited from a place where the person has stopped it. Nothing becomes of that. */
  takenBack: ReadonlyArray<Coming>;
  /** What is stored and has not come to it yet. */
  coming: ReadonlyArray<Coming>;
  readonly keys: Set<string>;
  readonly files: Array<AttachmentId>;
  /** The thread that has started it, for as long as it works for that. */
  worksFor: ThreadId | undefined;
  readonly followers: Set<Queue.Queue<ThreadEvent>>;
  live: string | null;
}

const ofReport = (key: string, { text, before, via, at, attachmentIds = [] }: Reported): Coming => ({
  key: kept(key),
  files: attachmentIds,
  content: { _tag: "User", text, from: "outside", before, via, report: { at } },
  place: undefined,
  by: undefined,
});
const withText = (one: Coming, text: string): Coming => ({ ...one, content: { ...one.content, text } });
export const react = (to: string, emoji: string, more: { readonly on?: string; readonly isBack?: boolean } = {}) =>
  `<react to="${to}"${more.on === undefined ? "" : ` on="${more.on}"`} ${more.isBack === true ? "without" : "with"}="${emoji}"/>`;
export const reply = (to: string, words: string, more: { readonly on?: string; readonly in?: string } = {}) =>
  asAgentWrites("reply", words, { to, ...more });
export const forward = (to: string, ...on: ReadonlyArray<string>) => `<forward on="${on.join(" ")}" to="${to}"/>`;
export const idOf = (event: ChatEvent): string => (event._tag === "MessageCreated" ? event.message.id : "");

const liveOf = (text: string): ThreadEvent => ({
  _tag: "Live",
  live: { partial: { _tag: "Assistant", text, thinking: "", toolCalls: [], error: null }, tools: [] },
});
/** As Loft keeps the keys that a plugin gives, whoever the message is from. */
const kept = (key: string) => `chat:${key}`;
const texts = ({ content }: { readonly content: ItemContent }) => (content._tag === "User" ? [content.text] : []);

/** Has nothing of it do anything any more, from the moment that `isDead` is so. */
const mortal = <Of extends object>(all: Of, isDead: () => boolean): Of => {
  const ends = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => (isDead() ? Effect.die(new Error("This server is dead")) : effect));
  const entries = Object.entries(all).map(([name, one]: [string, unknown]) => [
    name,
    Effect.isEffect(one)
      ? ends(one)
      : typeof one === "function"
        ? (...args: ReadonlyArray<unknown>) => {
            const done: unknown = Reflect.apply(one, all, args);
            return Effect.isEffect(done) ? ends(done) : done;
          }
        : one,
  ]);
  // SAFETY: each has the name and the type that it had.
  return Object.fromEntries(entries) as Of;
};

/** Time goes by meanwhile, as a service takes some for what it is told. */
export const asTimePasses = Effect.fnUntraced(function* <A, E, R>(what: string, effect: Effect.Effect<A, E, R>) {
  const going = yield* Effect.forkChild(effect, { startImmediately: true });
  yield* Effect.sync(() => going.pollUnsafe() !== undefined).pipe(
    passing("1 second"),
    waitUntil(what, (is) => is),
  );
  return yield* Fiber.join(going);
});
const closed = (scope: Scope.Closeable) => asTimePasses("the server to end", Scope.close(scope, Exit.void));

interface Server {
  readonly chats: Chats["Service"];
  readonly scope: Scope.Closeable;
  isDead: boolean;
}

/** The service, and the zone that its connection is in. */
export interface Served {
  readonly quay: Quay;
  readonly zoneId?: ZoneId;
}

/**
 * The whole chat, but for Loft around it and for the service: threads are only in memory, and what an agent says the test
 * says for it. Servers come and go over the same threads and the same store.
 */
export const makeChatHost = Effect.fnUntraced(function* (...given: ReadonlyArray<Served>) {
  const served = given.length === 0 ? [{ quay: yield* makeQuay() }] : given;
  const store = Context.get(yield* Layer.build(ChatStoreTest), ChatStore);
  const sql = Context.get(yield* Layer.build(WithoutDatabase), SqlClient.SqlClient);
  const talks = new Map<ThreadId, Talk>();
  const projects: Array<Project> = [];
  /** Also those that were answered. */
  const requests = yield* SubscriptionRef.make<ReadonlyArray<Request>>([]);
  const requestOf = (id: RequestId) =>
    Effect.flatMap(SubscriptionRef.get(requests), (all) => {
      const found = all.find((one) => one.id === id);
      return found === undefined ? Effect.fail(new NotFound({ entity: "Request", id })) : Effect.succeed(found);
    });
  /** The first answer counts. */
  const answer = Effect.fnUntraced(function* (id: RequestId, ending: Ending) {
    if ((yield* requestOf(id)).answer !== null) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: "It was answered already." });
    }
    return yield* SubscriptionRef.update(requests, (all) =>
      all.map((one) => (one.id === id ? Object.assign({}, one, { answer: ending }) : one)),
    );
  });
  const added = yield* makeAdded<PluginTools>();
  const channels = yield* makeAdded<NotificationChannel>();
  const begins = yield* PubSub.unbounded<ThreadId>();
  const settled = yield* PubSub.unbounded<ThreadId>();
  const off = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set());

  const talkOf = (id: ThreadId) =>
    Effect.suspend(() => {
      const talk = talks.get(id);
      return talk === undefined ? Effect.fail(new NotFound({ entity: "Thread", id })) : Effect.succeed(talk);
    });
  const known = (id: ThreadId) => Effect.orDie(talkOf(id));
  const tell = ({ followers }: Talk, ...events: ReadonlyArray<ThreadEvent>) =>
    Effect.forEach([...followers], (queue) => Queue.offerAll(queue, events), { discard: true });
  const stateOf = ({ thread: { state } }: Talk): ThreadEvent => ({ _tag: "State", state });

  /** The last turn is this now, with these items more. */
  const write = Effect.fnUntraced(function* (
    talk: Talk,
    turn: Omit<Turn, "items">,
    ...contents: ReadonlyArray<ItemContent>
  ) {
    const after = talk.position;
    const items = contents.map((content) => ({ position: (talk.position += 1), content, createdAt: 0, parts: [] }));
    const before = talk.turns.at(-1);
    const isSame = before?.ordinal === turn.ordinal;
    const whole = { ...turn, items: [...(isSame ? before.items : []), ...items] };
    talk.turns = [...(isSame ? talk.turns.slice(0, -1) : talk.turns), whole];
    talk.thread = { ...talk.thread, state: turn.state === "running" ? "running" : "idle" };
    talk.live = null;
    yield* tell(talk, { _tag: "Turns", branchId: talk.branchId, after, turns: [{ ...turn, items }] }, stateOf(talk));
  });
  const begin = Effect.fnUntraced(function* (
    talk: Talk,
    { content, place, by }: Coming,
    ...held: ReadonlyArray<Coming>
  ) {
    yield* write(
      talk,
      {
        ordinal: (talk.turns.at(-1)?.ordinal ?? 0) + 1,
        first: talk.position + 1,
        state: "running",
        startedAt: 0,
        endedAt: null,
        usage: {},
        isShared: false,
        context: null,
        places: place === undefined ? [] : [place],
        ...(by === undefined ? {} : { askedBy: [{ id: TokenId.make(by), name: by, limitsAt: null, isLifted: false }] }),
      },
      ...held.map((one) => one.content),
      content,
    );
    yield* PubSub.publish(begins, talk.thread.id);
  });
  /** Those that begin with what waits only as somebody looks whether they rest. */
  const slowOnes = new Set<ThreadId>();
  const next = Effect.fnUntraced(function* (talk: Talk) {
    const [first, ...others] = talk.waiting;
    if (first !== undefined) {
      talk.waiting = others;
      yield* begin(talk, first);
    }
  });
  /**
   * The person speaks to an agent at once, but in a chat only where it does not work for somebody else. What others say
   * waits until it is done.
   */
  const receive = Effect.fnUntraced(function* (id: ThreadId, coming: Coming) {
    const talk = yield* talkOf(id);
    if (talk.keys.has(coming.key)) {
      return;
    }
    talk.keys.add(coming.key);
    talk.files.push(...coming.files);
    const last = talk.turns.at(-1);
    if (last?.state !== "running") {
      const held = coming.content.from === undefined ? talk.held : [];
      talk.held = talk.held.slice(held.length);
      yield* begin(talk, coming, ...held);
    } else if (coming.content.from === undefined && (last.askedBy === undefined || coming.place === undefined)) {
      const { items: _items, places = [], ...turn } = last;
      const isOfSame = turn.askedBy === undefined && coming.place !== undefined;
      yield* write(talk, { ...turn, places: isOfSame ? [...places, coming.place] : places }, coming.content);
    } else {
      talk.waiting = [...talk.waiting, coming];
    }
  });
  /** How many threads may begin with reports, and have. */
  let mostReports = Infinity;
  let begunByReports = 0;
  let areReportsAsked = false;
  /** Why nothing is taken now. */
  let refusal: string | undefined;
  const levels = new Map<string, ReadonlyArray<string>>();
  const heardOf = new Set<ThreadId>();
  const files = new Map<AttachmentId, string>();
  /** As in Loft, an agent begins with a message once that is stored with all that belongs to it. */
  const put = Effect.fnUntraced(function* (id: ThreadId, coming: Coming) {
    const talk = yield* talkOf(id);
    if (refusal !== undefined) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: refusal });
    }
    talk.coming = [...talk.coming, coming];
    return yield* sql.afterCommit(
      Effect.orDie(receive(id, coming)).pipe(
        // Only then, so that there is no moment at which it neither waits nor has come.
        Effect.ensuring(
          Effect.sync(() => {
            talk.coming = talk.coming.filter((one) => one !== coming);
          }),
        ),
      ),
    );
  });
  const newThread = (projectId: ProjectId, title: string) => {
    const thread = threadOf(crypto.randomUUID(), { projectId, title });
    const talk: Talk = {
      thread,
      branchId: BranchId.make(crypto.randomUUID()),
      turns: [],
      position: 0,
      waiting: [],
      held: [],
      takenBack: [],
      coming: [],
      keys: new Set(),
      files: [],
      worksFor: undefined,
      followers: new Set(),
      live: null,
    };
    talks.set(thread.id, talk);
    return thread.id;
  };
  /** As in Loft, one that begins with a message is at work from the moment that it is there. */
  const beginWith = Effect.fnUntraced(function* (
    projectId: ProjectId,
    title: string,
    comingTo: (id: ThreadId) => Coming,
  ) {
    const id = newThread(projectId, title);
    const talk = yield* known(id);
    talk.thread = { ...talk.thread, state: "running" };
    yield* put(id, comingTo(id));
    return id;
  });

  /** Of one that waits for a turn of its own. Answers whether it does. */
  const change = (id: ThreadId, key: string, to: (one: Coming) => ReadonlyArray<Coming>): boolean => {
    const talk = talks.get(id);
    const isIt = (one: Coming) => one.key === kept(key);
    if (talk?.waiting.some(isIt) !== true) {
      return false;
    }
    talk.waiting = talk.waiting.flatMap((one) => (isIt(one) ? to(one) : [one]));
    return true;
  };
  const placeOf = (place: { readonly key: string; readonly name: string } | undefined) =>
    place === undefined ? undefined : { plugin: CHAT, ...place };
  const ofPerson = ({ key, text, via, before, forwarded, place, attachmentIds = [] }: PersonsMessage): Coming => ({
    key: kept(key),
    files: attachmentIds,
    content: {
      _tag: "User",
      text,
      via,
      sentAs: kept(key),
      ...(before === undefined ? {} : { before }),
      ...(forwarded === undefined ? {} : { forwarded }),
    },
    place: placeOf(place),
    by: undefined,
  });
  const ofOthers = (key: string, asking: Asking): Coming => {
    const { text, standing, place, note, writer } = asking;
    return {
      key: kept(key),
      files: asking.attachmentIds ?? [],
      content: {
        _tag: "User",
        text,
        from: writer === undefined ? "automation" : "outside",
        ...(note === undefined ? {} : { note }),
        ...(writer === undefined ? {} : { writer }),
        ...(asking.writer === undefined || asking.sentAs === undefined ? {} : { sentAs: asking.sentAs }),
        ...("via" in asking ? { via: asking.via } : {}),
        ...("before" in asking ? { before: asking.before } : {}),
      },
      place: placeOf(place),
      by: standing ?? undefined,
    };
  };

  /** What agents can send, by their paths. */
  const sendable = new Map<string, ByteSource.ByteSource>();
  /** What was asked to be written down, and what comes of the next ones: no words without it. */
  const spoken: Array<SpokenThere["at"]> = [];
  const wordsOf: Array<string> = [];
  const LoftHere = Layer.mergeAll(
    Layer.succeed(SqlClient.SqlClient, sql),
    SecureRandom.layerWebCrypto,
    Layer.succeed(Self, { id: CHAT, name: "Chat", tell: () => Effect.void }),
    Layer.succeed(TurnedOff, {
      has: (row, page = CHAT) => Effect.map(SubscriptionRef.get(off), (all) => all.has(`${page} ${row}`)),
      changes: Stream.map(SubscriptionRef.changes(off), () => undefined),
      forget: () => Effect.void,
    }),
    Layer.succeed(Tools, { add: added.add }),
    // A bot has other uses, so only a person turns it on.
    Layer.succeed(NotificationChannels, { add: channels.add, turnOn: () => Effect.die(new Error("Nobody asked")) }),
    Layer.mock(People, {
      // The service knows Anna and Mira, and nobody else whom the person may know.
      written: (text) =>
        Effect.succeed(
          replaceMentions(text, ({ id, label }) => (["anna", "me"].includes(id) ? `<@u-${id}>` : `@${label}`)),
        ),
    }),
    Layer.mock(Projects, {
      list: Effect.sync(() => [...projects]),
      make: (name, zoneId = HERE) =>
        Effect.sync(() => {
          const project = projectOf(crypto.randomUUID(), { name, zoneId });
          projects.push(project);
          return project;
        }),
    }),
    Layer.succeed(Speech, {
      write: ({ at }) =>
        Effect.suspend(() => {
          spoken.push(at);
          const words = wordsOf.shift();
          return words === undefined
            ? new NotWritten({ reason: "NoModel", detail: "No model is chosen that writes down speech" })
            : Effect.succeed(words);
        }),
    }),
    Layer.mock(ProjectFiles, {
      take: ({ path }) =>
        Effect.suspend(() => {
          const found = sendable.get(path);
          return found === undefined ? Tool.failed(`No file ${path}`) : Effect.succeed(found);
        }),
      named: ({ path }) => Effect.succeed({ place: null, path }),
    }),
    Layer.mock(Threads, {
      line: noDatabase,
      isShown: noDatabase,
      zones: Statement.fragment([]),
      get: Effect.fnUntraced(function* (id) {
        const talk = yield* talkOf(id);
        const { thread } = talk;
        yield* thread.state !== "running" && slowOnes.delete(id) ? next(talk) : Effect.void;
        return { ...thread, ...(talk.held.length === 0 ? {} : { held: talk.held.length }) };
      }),
      begins: Stream.fromPubSub(begins),
      settled: Stream.fromPubSub(settled),
      add: Effect.fnUntraced(function* (...[id, all, { remember }]: Parameters<Threads["Service"]["add"]>) {
        const talk = talks.get(id);
        const last = talk?.turns.at(-1);
        for (const { key, item } of talk === undefined || last === undefined ? [] : all) {
          if (talk !== undefined && last !== undefined && !talk.keys.has(key)) {
            talk.keys.add(key);
            const { items: _items, ...turn } = last;
            yield* write(talk, turn, item);
          }
        }
        yield* remember;
      }),
    }),
    Layer.mock(Person, {
      begin: ({ projectId, message, title = message.text }) => beginWith(projectId, title, () => ofPerson(message)),
      say: (id, message) => put(id, ofPerson(message)),
      stop: (id, { key }) =>
        Effect.flatMap(talkOf(id), (talk) => {
          const taken = talk.waiting.filter(({ place }) => place?.key === key);
          talk.takenBack = [...talk.takenBack, ...taken];
          talk.waiting = talk.waiting.filter((one) => !taken.includes(one));
          const last = talk.turns.at(-1);
          return last?.state === "running" && last.places?.some((place) => place.key === key) === true
            ? ends(id, "stopped")
            : Effect.void;
        }),
      follow: (id, after) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const talk = yield* talkOf(id);
            const queue = yield* Queue.unbounded<ThreadEvent>();
            const position = after?.position ?? 0;
            const turns = talk.turns.flatMap((turn, index) => {
              const items = turn.items.filter((item) => item.position > position);
              return items.length > 0 || index === talk.turns.length - 1 ? [{ ...turn, items }] : [];
            });
            yield* Queue.offerAll(queue, [
              ...(turns.length === 0
                ? []
                : [{ _tag: "Turns" as const, branchId: talk.branchId, after: position, turns }]),
              stateOf(talk),
              ...(talk.live === null ? [] : [liveOf(talk.live)]),
            ]);
            yield* Effect.acquireRelease(
              Effect.sync(() => talk.followers.add(queue)),
              () => Effect.sync(() => talk.followers.delete(queue)),
            );
            return Stream.fromQueue(queue);
          }),
        ),
      asked: Stream.map(SubscriptionRef.changes(requests), openOnes),
      request: requestOf,
      answer,
      describe: ({ action }, foreign) =>
        Effect.succeed({
          does: foreign(action.target),
          about: undefined,
          startsIn: undefined,
          account: [],
          doubt: undefined,
          unsure: undefined,
          hostKey: undefined,
          files: [],
          at: undefined,
        }),
      placesOf: ({ threadId }) =>
        Effect.sync(() => {
          const talk = talks.get(threadId);
          const at = talk?.worksFor ?? threadId;
          return (talks.get(at)?.turns.at(-1)?.places ?? []).map(({ key, name }) => ({ threadId: at, key, name }));
        }),
      hears: (id) => Effect.sync(() => void heardOf.add(id)),
      linkTo: (id) => `https://loft.example/threads/${id}`,
    }),
    Layer.mock(Work, {
      begin: ({ title, place, asking }) =>
        beginWith("projectId" in place ? place.projectId : ProjectId.make(crypto.randomUUID()), title, (id) =>
          ofOthers(`begun ${id}`, asking),
        ),
      send: (id, key, asking) => put(id, ofOthers(key, asking)),
      report: ({ projectId, title, reported }) => {
        if (begunByReports >= mostReports) {
          return Effect.succeed("tooOften");
        }
        begunByReports += 1;
        return beginWith(projectId, title, (id) => ofReport(`begun ${id}`, reported));
      },
      reportMore: (id, key, reported) => put(id, ofReport(key, reported)),
      asksForReports: () => Effect.succeed(areReportsAsked),
      reword: (id, key, text) => Effect.sync(() => change(id, key, (one) => [withText(one, text)])),
      withdraw: (id, key) => Effect.sync(() => change(id, key, () => [])),
      waiting: (id, start) =>
        Effect.sync(() => {
          const { waiting = [], held = [], coming = [] } = talks.get(id) ?? {};
          return [...waiting, ...held, ...coming].filter(({ key }) => key.startsWith(kept(start))).length;
        }),
      unread: (id, keys) =>
        Effect.sync(() => {
          const { waiting = [], held = [], coming = [], takenBack = [] } = talks.get(id) ?? {};
          const asked = new Set(keys.map(kept));
          return {
            coming: [...waiting, ...coming].filter(({ key }) => asked.has(key)).length,
            stopped: [...held, ...takenBack].filter(({ key }) => asked.has(key)).length,
          };
        }),
      keep: ({ name }) =>
        Effect.sync(() => {
          const id = AttachmentId.make(crypto.randomUUID());
          files.set(id, name);
          return id;
        }),
      put: (_, { name }) => Effect.succeed(`/attachments/${name}`),
      reachOf: ({ threadId }) =>
        Effect.sync(() => {
          const by = talks.get(threadId)?.turns.at(-1)?.askedBy?.[0]?.name;
          return {
            isForOutside: by !== undefined,
            hasProject: () => true,
            hasZone: () => true,
            threads: (ids) => Effect.succeed(new Set(ids)),
            standing: by === undefined ? null : standingOf(by),
            standsBehind: () => Effect.succeed(true),
          };
        }),
      standingFor: ({ who, levels: all }) =>
        Effect.sync(() => {
          levels.set(calledOf(who), all);
          return standingOf(calledOf(who));
        }),
    }),
  );

  const says = Effect.fnUntraced(function* (id: ThreadId, text: string, isCut = false) {
    const talk = yield* known(id);
    const { items: _items, ...turn } = yield* Effect.fromNullishOr(talk.turns.at(-1)).pipe(Effect.orDie);
    yield* write(talk, turn, {
      _tag: "Assistant",
      text,
      thinking: "",
      toolCalls: [],
      error: null,
      ...(isCut ? { stopped: true as const } : {}),
    });
  });
  const ends = Effect.fnUntraced(function* (id: ThreadId, state: Exclude<TurnState, "running"> = "done") {
    const talk = yield* known(id);
    const { items: _items, ...turn } = yield* Effect.fromNullishOr(talk.turns.at(-1)).pipe(Effect.orDie);
    if (state === "stopped") {
      const held = talk.waiting.filter(({ content }) => content.from === undefined);
      talk.held = [...talk.held, ...held];
      talk.waiting = talk.waiting.filter((one) => !held.includes(one));
    }
    yield* write(talk, { ...turn, state });
    yield* PubSub.publish(settled, id);
    yield* slowOnes.has(id) ? Effect.void : next(talk);
  });

  /** Its agent calls a tool. Answers with what the person was asked, and what the agent was told. */
  const calls = Effect.fnUntraced(function* (
    threadId: ThreadId,
    name: string,
    input: object,
    callId: string = crypto.randomUUID(),
  ) {
    const { thread, turns } = yield* known(threadId);
    const tool = (yield* added.all).flatMap(({ thing }) => thing.tools).find((one) => one.name === name);
    const { asks, run } = yield* Effect.orDie(Effect.fromNullishOr(tool));
    const isForOutside = turns.at(-1)?.askedBy !== undefined;
    const call = { callId: CallId.make(callId), inScript: false, output: () => {}, resumes: () => false };
    const calling = Effect.gen(function* () {
      const asked = asks === undefined ? [] : yield* asks.of(input, { isForOutside, callId: call.callId });
      return { asked, said: Tool.outputOf(yield* run(input, call)).text };
    }).pipe(
      Effect.catchTag("ToolFailure", ({ message }) => Effect.succeed({ asked: [], said: message })),
      Effect.provideService(Caller, { threadId, projectId: thread.projectId, isSubagent: false }),
    );
    return yield* asTimePasses("the tool to be done", calling);
  });

  let server: Server | undefined;
  const chats = Effect.suspend(() => Effect.orDie(Effect.fromNullishOr(server?.chats)));
  /** Those that are up with the server; another one comes with `connect`. */
  const connectTo = Effect.fnUntraced(function* (now: Server, { quay, zoneId = HERE }: Served) {
    const connection = quay.connection(zoneId);
    const mortalOne: ChatConnection = { ...connection, adapter: mortal(connection.adapter, () => now.isDead) };
    const by = { id: PluginId.make(quay.chat.platform), name: quay.chat.platform, tell: () => Effect.void };
    yield* now.chats.add(mortalOne, by).pipe(Scope.provide(now.scope));
    yield* quay.isHeard.pipe(waitUntil("the service to be heard", (is) => is));
  });
  const connect = (one: Served) =>
    Effect.flatMap(Effect.orDie(Effect.fromNullishOr(server)), (now) => connectTo(now, one));
  const makeServer = Effect.fnUntraced(function* (all: ReadonlyArray<Served>) {
    const scope = yield* Scope.make();
    const life = { isDead: false };
    const tables = Object.entries(store).map(([name, table]) => [name, mortal(table, () => life.isDead)]);
    const services = yield* Layer.buildWithScope(
      Layer.mergeAll(tools, ruleTools, reportTools).pipe(
        Layer.provideMerge(ChatsLive),
        // SAFETY: the same tables by the same names.
        Layer.provide(Layer.succeed(ChatStore, Object.fromEntries(tables) as ChatStore["Service"])),
        Layer.provide(LoftHere),
      ),
      scope,
    );
    const made: Server = Object.assign(life, { chats: Context.get(services, Chats), scope });
    yield* Effect.forEach(all, (one) => connectTo(made, one), { discard: true });
    return made;
  });
  const start = Effect.fnUntraced(function* (all: ReadonlyArray<Served> = served) {
    server = yield* makeServer(all);
  });
  const stop = Effect.suspend(() => {
    const before = server;
    server = undefined;
    return before === undefined ? Effect.void : closed(before.scope);
  });
  yield* Effect.addFinalizer(() => stop);
  yield* start();

  /** The one whose agent is at a message with these words. */
  const heardBy = (words: string) =>
    Effect.sync(() =>
      [...talks.values()].findLast(
        ({ turns }) =>
          turns.at(-1)?.state === "running" && turns.at(-1)?.items.flatMap(texts).at(-1)?.includes(words) === true,
      ),
    ).pipe(
      passing("1 second"),
      waitForSome(`an agent that hears “${words}”`),
      Effect.map(({ thread }) => thread.id),
    );

  return {
    store,
    chats,
    sendable,
    spoken,
    wordsOf,
    calls,
    start,
    stop,
    connect,
    /** Another server beside it, over the same store, until the test is over. */
    startAnother: Effect.asVoid(Effect.acquireRelease(makeServer(served), ({ scope }) => closed(scope))),
    /** It ends in the middle of what it does, and nothing of it is tidied up. */
    kill: Effect.suspend(() => {
      if (server !== undefined) {
        server.isDead = true;
      }
      return stop;
    }),
    /** Its row is on the page of the plugin of its service. */
    turnOff: (id: ConnectionId, isOff: boolean) =>
      SubscriptionRef.update(off, (all) => {
        const row = `${id.slice(0, id.indexOf(":"))} ${id}`;
        return new Set(isOff ? [...all, row] : [...all].filter((one) => one !== row));
      }),
    /** The person has linked their account there. */
    link: Effect.fnUntraced(function* (quay: Quay, id: ConnectionId = QUAY) {
      const direct = yield* quay.direct(ME);
      const { code } = yield* Effect.flatMap(chats, ({ link }) => link(id));
      yield* quay.says(direct, code);
      return direct;
    }),

    /** By which Loft tells the person something in the chats, once there is one. */
    channel: Effect.map(channels.all, ([one]) => one?.thing).pipe(waitForSome("a channel for notifications")),
    heardBy,
    /** What the agent has written, as it is stored, and as it is just being written. */
    says,
    writes: Effect.fnUntraced(function* (id: ThreadId, text: string) {
      const talk = yield* known(id);
      talk.live = text;
      yield* tell(talk, liveOf(text));
    }),
    /** It asks the person something and waits. Answers with the ID of that. */
    asks: Effect.fnUntraced(function* (threadId: ThreadId, wanted: Ask) {
      const { turns } = yield* known(threadId);
      const id = RequestId.make(crypto.randomUUID());
      const programs = turns.at(-1)?.askedBy?.map(({ name }) => name);
      const request: Request = {
        id,
        threadId,
        callId: CallId.make("call"),
        ask: wanted,
        answer: null,
        createdAt: 0,
        ...(programs === undefined ? {} : { programs }),
      };
      yield* SubscriptionRef.update(requests, (all) => [...all, request]);
      return id;
    }),
    /** Its agent goes on without an answer. */
    isLeft: (id: RequestId) =>
      SubscriptionRef.update(requests, (all) =>
        all.map((one) => (one.id === id ? Object.assign({}, one, { leftAt: 1 }) : one)),
      ),
    answerTo: (id: RequestId) => Effect.map(Effect.orDie(requestOf(id)), (request) => request.answer),
    /** The person answers it in the app. */
    answerInApp: (id: RequestId, ending: Ending) => Effect.orDie(answer(id, ending)),
    /** A thread that its agent has started, which works for it. */
    startFrom: Effect.fnUntraced(function* (root: ThreadId, title: string) {
      const { thread } = yield* known(root);
      const id = newThread(thread.projectId, title);
      const talk = yield* known(id);
      talk.worksFor = root;
      return id;
    }),
    /** Calls the tool by which its agent hands a place on, and answers with what it is told, and what the person was asked. */
    handsOn: Effect.fnUntraced(function* (threadId: ThreadId, input: object, callId = crypto.randomUUID()) {
      const { asked, said } = yield* calls(threadId, "hand_on", input, callId);
      return { asked: asked.map(({ detail }) => detail), said };
    }),
    /** The same with the one by which it proposes a rule. The person allows whatever it asks. */
    proposes: (threadId: ThreadId, input: object) => calls(threadId, "change", input),
    /** It gets the files of a message. */
    fetches: (threadId: ThreadId, message: string) =>
      Effect.map(calls(threadId, "fetch_files", { message }), ({ said }) => said),
    /** It writes back to somebody who was turned away. */
    writesBack: (threadId: ThreadId, input: object) => calls(threadId, "write_back", input),
    /** It asks how it writes to the person in their own chat. */
    writesToPerson: (threadId: ThreadId, input: object = {}) => calls(threadId, "write_to_person", input),
    /** It hands on what people have reported. Answers with what the person was asked about, and what it is told. */
    reports: (threadId: ThreadId, input: object, callId?: string) => calls(threadId, "report", input, callId),
    /** The one that works on a report writes to those who made it. */
    answersReport: (threadId: ThreadId, text: string) => calls(threadId, "answer", { text }),
    /** No more threads than these begin with reports from now on. */
    letReports: (most: number) =>
      Effect.sync(() => {
        mostReports = most;
      }),
    /** The person wants to be asked before each. */
    askForReports: Effect.sync(() => {
      areReportsAsked = true;
    }),
    /** Whether an agent has the tools of a set. */
    hasTools: Effect.fnUntraced(function* (threadId: ThreadId, set: string) {
      const { thread } = yield* known(threadId);
      const { areUseful = Effect.succeed(true) } = yield* Effect.orDie(
        Effect.fromNullishOr((yield* added.all).map(({ thing }) => thing).find((one) => one.set === set)),
      );
      return yield* Effect.provideService(areUseful, Caller, {
        threadId,
        projectId: thread.projectId,
        isSubagent: false,
      });
    }),
    /** The project that a thread is in. */
    projectOf: (id: ThreadId) => Effect.map(known(id), ({ thread }) => thread.projectId),
    /** What Loft calls the last time that a place was handed on. */
    lastMove: Effect.sync(
      () =>
        [...talks.values()]
          .flatMap(({ turns }) => turns.flatMap(({ items }) => items))
          .flatMap(({ content }) =>
            content._tag === "Plugin" ? Option.toArray(Option.map(asMoved(content.data), ({ id }) => id)) : [],
          )
          .at(-1) ?? "",
    ),
    /** What it shows of places that came or went and of files that were sent, for people. */
    movesIn: (id: ThreadId) =>
      Effect.map(known(id), ({ turns }) =>
        turns.flatMap(({ items }) =>
          items.flatMap(({ content }) => (content._tag === "Plugin" ? (content.text.split("\n")[0] ?? "") : [])),
        ),
      ),
    /** All that the chat has put into it, for its agent to read with what comes next. */
    notesTo: (id: ThreadId) =>
      Effect.map(known(id), ({ turns }) =>
        turns.flatMap(({ items }) => items.flatMap(({ content }) => (content._tag === "Plugin" ? [content.text] : []))),
      ),
    /** What it does now, by the name of the tool. */
    uses: Effect.fnUntraced(function* (id: ThreadId, name: string) {
      const talk = yield* known(id);
      const now = [{ callId: CallId.make(crypto.randomUUID()), name, output: "", calls: [] }];
      yield* tell(talk, { _tag: "Live", live: { partial: null, tools: now } });
    }),
    /** Nothing is taken from now on, for this reason. */
    refuse: (why: string) =>
      Effect.sync(() => {
        refusal = why;
      }),
    /** The person puts it aside. */
    close: (id: ThreadId) =>
      Effect.map(known(id), (talk) => {
        talk.thread = { ...talk.thread, closedAt: 1 };
      }),
    /** Of all threads that there are, in the order in which they began. */
    titles: Effect.sync(() => [...talks.values()].map(({ thread }) => thread.title)),
    /** How far its agent goes for whoever its last turn is for. */
    levelsOf: (id: ThreadId) =>
      Effect.map(known(id), ({ turns }) => levels.get(turns.at(-1)?.askedBy?.[0]?.name ?? "")),
    /** The names of the files that came to it. */
    filesTo: (id: ThreadId) => Effect.map(known(id), (talk) => talk.files.map((one) => files.get(one))),
    /** How many messages wait for a turn of their own. */
    waitingIn: (id: ThreadId) => Effect.map(known(id), ({ waiting }) => waiting.length),
    isAtWork: (id: ThreadId) => Effect.map(known(id), ({ thread }) => thread.state === "running"),
    /** Who else than the person has a hand in its last turn. */
    askedBy: (id: ThreadId) => Effect.map(known(id), ({ turns }) => turns.at(-1)?.askedBy?.map(({ name }) => name)),
    ends,
    /** What waits for it is gone, and nobody says so. */
    loses: (id: ThreadId) =>
      Effect.map(known(id), (talk) => {
        talk.waiting = [];
      }),
    /** It reads what waits of whoever has a hand in its turn, before that is over. */
    readsOn: Effect.fnUntraced(function* (id: ThreadId) {
      const talk = yield* known(id);
      const { items: _items, ...turn } = yield* Effect.fromNullishOr(talk.turns.at(-1)).pipe(Effect.orDie);
      const its = talk.waiting.filter(({ by }) => by !== undefined && turn.askedBy?.some(({ name }) => name === by));
      talk.waiting = talk.waiting.filter((one) => !its.includes(one));
      yield* write(talk, turn, ...its.map(({ content }) => content));
    }),
    answers: (id: ThreadId, text: string) => Effect.andThen(says(id, text), ends(id)),
    /** A project of the person. */
    project: (name: string, more: { readonly zoneId?: ZoneId; readonly parentId?: ProjectId } = {}) =>
      Effect.sync(() => {
        const made = projectOf(crypto.randomUUID(), { name, zoneId: HERE, ...more });
        projects.push(made);
        return made.id;
      }),
    /** A thread there whose agent has done nothing yet. */
    threadIn: (projectId: ProjectId, title = "Work") => Effect.sync(() => newThread(projectId, title)),
    /** An agent is given work by itself, and is told first where it may write. Answers with that. `by` has a hand in it. */
    automates: Effect.fnUntraced(function* (id: ThreadId, text: string, by?: string) {
      const places = yield* Effect.flatMap(chats, ({ placesFor }) => placesFor(id));
      yield* receive(id, {
        key: crypto.randomUUID(),
        content: { _tag: "User", text, from: "automation" },
        place: undefined,
        by,
        files: [],
      }).pipe(Effect.orDie);
      return places.map(({ name, called, isFirst }) => ({ name, called, isFirst }));
    }),
    /** Work that a thread has given a subagent. */
    subagentOf: Effect.fnUntraced(function* (parent: ThreadId) {
      const { thread } = yield* known(parent);
      const id = newThread(thread.projectId, "Part");
      const talk = yield* known(id);
      talk.thread = { ...talk.thread, parent: { threadId: parent, callId: CallId.make("call") } };
      return id;
    }),
    /** Once it rests, it begins with what waits just as the chat looks whether there is something. */
    beginsLate: (id: ThreadId) => Effect.sync(() => void slowOnes.add(id)),
    /** Whether the person is told that it is done, though they did not begin its turn. */
    isHeardOf: (id: ThreadId) => Effect.sync(() => heardOf.has(id)),
    /** The person writes in the app. */
    inApp: (id: ThreadId, text: string) =>
      receive(id, {
        key: crypto.randomUUID(),
        content: { _tag: "User", text },
        place: undefined,
        by: undefined,
        files: [],
      }).pipe(Effect.orDie),
    /** What its agent was told, by whomever. */
    toldTo: (id: ThreadId) =>
      Effect.map(known(id), ({ turns }) =>
        turns.flatMap(({ items }) => items.flatMap(({ content }) => (content._tag === "User" ? [content] : []))),
      ),
    tieAt: (id: ConnectionId, place: ChatThread.ChatThread) =>
      store.ties.at(id, ChatThread.toString(place)).pipe(Effect.orDie, waitForSome("the thread of a place")),
    /** All that is new there goes to this thread. */
    into: (id: ConnectionId, threadId: ThreadId) =>
      store.rules
        .set(id, { about: { _tag: "Everywhere" }, says: { goesTo: { _tag: "Thread", threadId } } })
        .pipe(Effect.orDie),
  };
});
export type ChatHost = Effect.Success<ReturnType<typeof makeChatHost>>;
