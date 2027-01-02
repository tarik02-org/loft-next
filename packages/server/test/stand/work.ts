/* oxlint-disable loft/tests-wait -- No test: it lets real servers work in real time, and what takes too long is what it looks for. */
import Undici from "@effect/platform-node/Undici";
import { databaseNow } from "@loft/database/time";
import type { EngineId } from "@loft/domain/Engine";
import { LevelId } from "@loft/domain/LevelId";
import type { ModelId } from "@loft/domain/Model";
import type { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { STOPPED_AGAIN } from "../../src/history/stoppedAgain.ts";
import { makeAuthenticator } from "../support/fakes/authenticator.ts";
import { askedWith } from "../support/kits/asked.ts";
import { DEMO } from "./pair.ts";
import type { Pair } from "./pair.ts";

const LOOK = "500 millis";
/** What an open page may be later than somebody who asks again and again. */
const LATE_MS = 10_000;
const CHAT_MS = 30_000;
const AUTOMATIONS = 4;
/** What a thread says where its server ended as the model answered. With any other failure something went wrong. */
const BROKEN_OFF = "The server stopped while the model answered.";

const wait = <A, E, R>(look: Effect.Effect<A, E, R>, isSo: (found: A) => boolean) =>
  Effect.repeat(look, { schedule: Schedule.spaced(LOOK), until: isSo });
const isOver = ({ state, leftCalls }: Thread) => state === "idle" && leftCalls === undefined;
const pressedOf = (pressed: number) => (pressed === 0 ? "" : ` Continue ×${pressed}`);
const decodeChallenge = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ challenge: Schema.String })));
const decodeAutomation = Schema.decodeUnknownEffect(Schema.Struct({ id: Schema.String }));
const decodeRuns = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      at: Schema.Finite,
      state: Schema.String,
      detail: Schema.NullOr(Schema.String),
      threadId: Schema.NullOr(ThreadId),
    }),
  ),
);

export const JOBS = [
  "chat",
  "command",
  "steps",
  "subagents",
  "answer",
  "question",
  "automation",
  "terminal",
  "upload",
  "signIn",
] as const;
export type JobName = (typeof JOBS)[number];
/** Begins something before it happens, and answers with what sees it to its end and says how that went. */
type Job = Effect.Effect<{ readonly finish: Effect.Effect<string, unknown> }, unknown, Scope.Scope>;

/** What people and agents do at Loft, each with words of its own by which it is found again. */
export const makeWork = Effect.fn("makeWork")(function* ({ person, machine, environment, sql, api }: Pair) {
  const fs = yield* FileSystem.FileSystem;
  const { loft, patiently, items } = person;
  const marks = `${machine.home}/marks`;
  const findings = yield* Ref.make<ReadonlyArray<string>>([]);
  const checks = yield* Ref.make<ReadonlyArray<Effect.Effect<void, unknown>>>([]);
  /** Commands wait for this file, so that all of them are at work as it happens. */
  const gate = yield* Ref.make(`${machine.home}/gate-0`);
  let words = 0;

  const word = (kind: string) => `${kind}-${(words += 1)}-${crypto.randomUUID().slice(0, 6)}`;
  const find = (what: string) => Ref.update(findings, (all) => [...all, what]);
  const marked = Effect.fnUntraced(function* (mark: string) {
    const text = yield* Effect.orElseSucceed(fs.readFileString(marks), () => "");
    return text.split("\n").filter((line) => line === mark).length;
  });
  /** Looks once all is over: what was paused may come back and do it again. */
  const later = (check: Effect.Effect<void, unknown>) => Ref.update(checks, (all) => [...all, check]);
  const once = Effect.fnUntraced(function* (mark: string, what: string) {
    const times = yield* marked(mark);
    yield* times === 1 ? Effect.void : find(`${what} ran ${times} times (${mark})`);
  });

  const newThread = Effect.fnUntraced(function* (
    text: string,
    by: { readonly model: ModelId; readonly engine?: EngineId } = { model: DEMO },
  ) {
    const newId = crypto.randomUUID();
    return yield* patiently(
      loft["threads.start"]({
        newId,
        place: { parentId: null, environmentIds: [environment.id] },
        ...by,
        effort: null,
        level: LevelId.make("full"),
        message: { text, attachmentIds: [] },
      }),
    );
  });
  const rowOf = (threadId: ThreadId) =>
    Effect.flatMap(patiently(loft["threads.some"]({ threadIds: [threadId] })), ([row]) =>
      row === undefined ? Effect.die(new Error(`${threadId} is gone`)) : Effect.succeed(row),
    );

  /** Presses Continue where a server's end broke an answer off, and counts that. */
  const rest = Effect.fn("Work.rest")(function* (threadId: ThreadId) {
    let pressed = 0;
    yield* wait(
      Effect.tap(rowOf(threadId), ({ state }) => {
        if (state !== "failed" || pressed >= 3) {
          return Effect.void;
        }
        return Effect.ignore(
          Effect.andThen(
            patiently(loft["threads.goOn"]({ newId: crypto.randomUUID(), threadId })),
            Effect.sync(() => {
              pressed += 1;
            }),
          ),
        );
      }),
      isOver,
    );
    return pressed;
  });

  /** Of all the thread has: an open page has only the end of it. `broken` counts what broke this answer off. */
  const answersIn = Effect.fnUntraced(function* (threadId: ThreadId, text: string) {
    const [row = { said: 0, answered: 0, broken: 0 }] = yield* sql<{ said: number; answered: number; broken: number }>`
      WITH all_items AS (
        SELECT i.position, i.kind, i.head->>'text' AS text, i.kind = 'Restart' AND i.head->>'after' IS NULL AS is_restart
        FROM items i JOIN branches b ON b.id = i.branch_id WHERE b.thread_id = ${threadId}
      ), asked AS (SELECT min(position) AS position FROM all_items WHERE kind = 'User' AND text = ${`= ${text}`})
      SELECT count(*) FILTER (WHERE kind = 'User' AND text = ${`= ${text}`})::int AS said,
        count(*) FILTER (WHERE kind = 'Assistant' AND text = ${text})::int AS answered,
        count(*) FILTER (WHERE (is_restart OR (kind = 'Failure' AND text IN (${BROKEN_OFF}, ${STOPPED_AGAIN}))) AND position > (SELECT position FROM asked)
          AND NOT EXISTS (
            SELECT 1 FROM all_items u WHERE u.kind = 'User' AND u.position > (SELECT position FROM asked)
              AND u.position < all_items.position
          ))::int AS broken
      FROM all_items
    `;
    return row;
  });
  const isBrokenOff = (threadId: ThreadId) =>
    Effect.map(
      sql`
        SELECT 1 FROM items i JOIN branches b ON b.id = i.branch_id
        WHERE b.thread_id = ${threadId} AND i.kind = 'Failure' AND i.head->>'text' IN (${BROKEN_OFF}, ${STOPPED_AGAIN})
      `,
      (found) => found.length > 0,
    );
  const holderOf = (threadId: ThreadId) =>
    Effect.map(
      sql<{ holder: string }>`SELECT holder FROM thread_leases WHERE thread_id = ${threadId}`,
      ([row]) => row?.holder,
    );
  /** Whether another server has it since. */
  const movedSince = Effect.fnUntraced(function* (threadId: ThreadId, before: string | undefined) {
    return (yield* holderOf(threadId)) === before ? "" : " at another server";
  });
  /** The stand-in for a model does not go on with a broken answer when it is asked to, so that one may have none. */
  const answeredOnce = Effect.fnUntraced(function* (threadId: ThreadId, text: string) {
    const { said, answered, broken } = yield* answersIn(threadId, text);
    yield* said === 1 && (answered === 1 || (answered === 0 && broken > 0))
      ? Effect.void
      : find(`The message ${text.slice(0, 30)} is there ${said} times and answered ${answered} times in ${threadId}`);
  });

  /** Somebody who writes the next message once the last one is answered. Says what the longest answer took. */
  const chat = Effect.gen(function* () {
    const page = yield* person.openPage();
    const { id } = yield* newThread("= hello");
    yield* rest(id);
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      const began = Date.now();
      const took: Array<number> = [];
      const said: Array<string> = [];
      let pressed = 0;
      while (Date.now() - began < CHAT_MS) {
        const text = word("chat");
        const at = Date.now();
        said.push(text);
        yield* page.send(id, `= ${text}`);
        const asked = Effect.gen(function* () {
          // It may say that it rests before it has heard the message.
          const ended = Effect.gen(function* () {
            pressed += yield* rest(id);
            return yield* answersIn(id, text);
          });
          const { answered } = yield* wait(ended, (found) => found.answered + found.broken > 0);
          if (answered === 0) {
            return;
          }
          yield* Effect.sleep(LATE_MS);
          yield* find(`An open page did not show the answer ${text} ${LATE_MS / 1000} s after it was there in ${id}`);
        });
        yield* Effect.raceFirst(page.seen(id, text), asked);
        took.push(Date.now() - at);
        yield* Effect.sleep("300 millis");
      }
      yield* rest(id);
      yield* later(Effect.forEach(said, (text) => answeredOnce(id, text), { discard: true }));
      return `${said.length} messages, the longest wait ${Math.round(Math.max(...took) / 100) / 10} s${page.refused() === 0 ? "" : ` refused ×${page.refused()}`}${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** Runs from before it happens until after that. */
  const gated = (mark: string) =>
    Effect.map(
      Ref.get(gate),
      (file) =>
        `echo begin-${mark} >> ${marks}; while [ ! -e ${file} ]; do sleep 0.1; done; sleep 6; echo ${mark} >> ${marks}`,
    );
  const ranOnce = (mark: string, what: string) =>
    Effect.andThen(once(`begin-${mark}`, what), once(mark, `The end of ${what.toLowerCase()}`));

  /** A command that runs while it happens. */
  const command = Effect.gen(function* () {
    const mark = word("command");
    const { id } = yield* newThread(`$ ${yield* gated(mark)}`);
    yield* wait(marked(`begin-${mark}`), (times) => times > 0);
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      const pressed = yield* rest(id);
      yield* later(ranOnce(mark, "A command"));
      return `${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** Commands one after the other, some of which fall into what happens. */
  const steps = Effect.gen(function* () {
    const mark = word("steps");
    const all = Array.from({ length: 10 }, (_, nth) => `${mark}-${nth}`);
    const file = yield* Ref.get(gate);
    const first = `$ echo begin-${mark} >> ${marks}; while [ ! -e ${file} ]; do sleep 0.1; done`;
    const { id } = yield* newThread(
      [first, ...all.map((one) => `$ sleep 0.5; echo ${one} >> ${marks}`)].join("\nthen "),
    );
    yield* wait(marked(`begin-${mark}`), (times) => times > 0);
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      const pressed = yield* rest(id);
      const check = Effect.gen(function* () {
        const times = yield* Effect.forEach(all, marked);
        // One that was broken off has the first of them, and no holes.
        const done = times.findLastIndex((count) => count > 0) + 1;
        const isRight =
          times.slice(0, done).every((count) => count === 1) && (done === all.length || (yield* isBrokenOff(id)));
        yield* isRight ? Effect.void : find(`Steps ran ${times.join(", ")} times (${mark}) in ${id}`);
      });
      yield* later(check);
      return `${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  const subagents = Effect.gen(function* () {
    const own = [word("sub"), word("sub")];
    const tasks = yield* Effect.forEach(own, gated);
    const { id } = yield* newThread(tasks.map((task) => `& $ ${task}`).join("\n"));
    yield* Effect.forEach(own, (mark) => wait(marked(`begin-${mark}`), (times) => times > 0), { discard: true });
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      yield* Effect.forEach(own, (mark) => wait(marked(mark), (times) => times > 0), { discard: true });
      const reports = Effect.map(patiently(items(id)), (all) =>
        all.flatMap(({ content }) => (content._tag === "Report" ? [content] : [])),
      );
      yield* wait(reports, ({ length }) => length >= own.length);
      const pressed = yield* rest(id);
      const check = Effect.gen(function* () {
        yield* Effect.forEach(own, (mark) => ranOnce(mark, "A subagent's command"), { discard: true });
        const told = yield* reports;
        const isRight =
          told.length === own.length &&
          new Set(told.map(({ threadId }) => threadId)).size === own.length &&
          told.every(({ state }) => state === "done");
        yield* isRight
          ? Effect.void
          : find(`${own.length} subagents were reported as ${told.map(({ state }) => state).join(", ")} in ${id}`);
      });
      yield* later(check);
      return `${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** An answer that is being written while it happens. */
  const answer = Effect.gen(function* () {
    // Longer ones are not in the row that `answersIn` reads.
    const mark = word("long");
    const text = `${mark} ${"pears and quinces ".repeat(200)}end`;
    const engine = api.engines[words % api.engines.length];
    const { id } = yield* newThread(`= ${text}`, { model: api.model, ...(engine === undefined ? {} : { engine }) });
    const asked = Effect.sync(() => askedWith(api, mark));
    yield* wait(asked, (times) => times > 0);
    yield* Effect.sleep("1 second");
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      const pressed = yield* rest(id);
      const check = Effect.gen(function* () {
        // Whole, and without what was cut off before it.
        const answers = yield* sql`
          SELECT 1 FROM items i JOIN branches b ON b.id = i.branch_id
          WHERE b.thread_id = ${id} AND i.kind IN ('User', 'Assistant')
        `;
        yield* answers.length === 2
          ? Effect.void
          : find(`The message ${mark} and its answer are ${answers.length} items in ${id}`);
        // Once more by itself, and once for each time that the person asked for it.
        const times = yield* asked;
        yield* times <= 2 + pressed ? Effect.void : find(`The model was asked ${times} times for ${mark} in ${id}`);
      });
      yield* later(check);
      const { broken } = yield* answersIn(id, text);
      const wentOn = broken > 0 && pressed === 0 ? ", went on by itself" : "";
      return `${engine}, asked ×${yield* asked}${wentOn}${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** A question that was asked before, and that two tabs answer at once. */
  const question = Effect.gen(function* () {
    const input = {
      questions: [{ name: "Colour", question: "Which?", choices: [{ label: "Red" }, { label: "Blue" }] }],
    };
    const { id } = yield* newThread(`! ask_person ${JSON.stringify(input)}`);
    const asked = Effect.map(patiently(loft["requests.ofThread"]({ threadId: id })), ([first]) => first);
    yield* wait(asked, (found) => found !== undefined);
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      yield* Effect.sleep("2 seconds");
      const request = yield* asked;
      if (request === undefined) {
        return yield* Effect.die(new Error("The question is gone"));
      }
      const say = patiently(
        loft["requests.answer"]({ requestId: request.id, answer: { _tag: "Said", said: [{ chosen: ["Blue"] }] } }),
      );
      const answers = yield* Effect.all([Effect.exit(say), Effect.exit(say)], { concurrency: 2 });
      yield* answers.some(({ _tag }) => _tag === "Success") ? Effect.void : find(`No tab could answer in ${id}`);
      const pressed = yield* rest(id);
      const check = Effect.gen(function* () {
        const results = yield* sql<{ text: string; isError: boolean }>`
          SELECT i.head->>'text' AS text, (i.head->>'isError')::boolean AS "isError"
          FROM items i JOIN branches b ON b.id = i.branch_id
          WHERE b.thread_id = ${id} AND i.kind = 'ToolResult' AND i.head->>'name' = 'ask_person'
        `;
        const isRight = results.length === 1 && results.every(({ isError, text }) => !isError && text.includes("Blue"));
        yield* isRight
          ? Effect.void
          : find(`A question came to ${results.map(({ text }) => text).join(" | ")} in ${id}`);
      });
      yield* later(check);
      return `${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** One that is due while it happens. */
  const automation = Effect.gen(function* () {
    const mark = word("due");
    // One after the other, from just before it happens on.
    const due = Date.now() + 8000 + 2000 * (words % AUTOMATIONS);
    const save = {
      newId: crypto.randomUUID(),
      projectId: null,
      title: mark,
      prompt: `$ echo ${mark} >> ${marks}`,
      trigger: { _tag: "Once", at: due },
      destination: {
        _tag: "NewProject",
        environmentIds: [environment.id],
        model: DEMO,
        effort: null,
        level: "full",
      },
      isOn: true,
    };
    const { id } = yield* Effect.flatMap(patiently(person.automation("create", save)), decodeAutomation);

    const finish = Effect.gen(function* () {
      const runs = Effect.flatMap(patiently(person.automation("runs", { automationId: id })), decodeRuns);
      const [run] = yield* wait(runs, (found) => found.length > 0);
      const threadId = run?.threadId ?? null;
      if (run === undefined || run.state !== "Started" || threadId === null) {
        return yield* Effect.as(find(`An automation did not start: ${run?.state} ${run?.detail}`), "not begun");
      }
      const pressed = yield* rest(threadId);
      const check = Effect.gen(function* () {
        const [times, { length }] = [yield* marked(mark), yield* runs];
        const isRight = length === 1 && (times === 1 || (times === 0 && (yield* isBrokenOff(threadId))));
        yield* isRight ? Effect.void : find(`An automation had ${length} runs, and its command ${times} (${mark})`);
      });
      yield* later(check);
      return `begun ${Math.round((run.at - due) / 100) / 10} s late${pressedOf(pressed)}`;
    });
    return { finish };
  });

  /** The screen of a terminal as a tab has it: what was printed before comes again with each connection. */
  const typed = (terminalId: string, line: string, wanted: string) =>
    Effect.callback<void, { readonly _tag: "NotAnswered" }>((resume) => {
      let screen = "";
      const socket = new Undici.WebSocket(`${person.origin.replace("http", "ws")}/api/terminals/${terminalId}/socket`, {
        headers: { cookie: person.cookie() },
      });
      socket.binaryType = "arraybuffer";
      const isThere = () => screen.includes(wanted);
      let hasTyped = false;
      socket.addEventListener("message", ({ data }) => {
        if (!(data instanceof ArrayBuffer)) {
          return;
        }
        screen += Buffer.from(data).toString();
        // An empty one comes after all that was there before.
        if (data.byteLength === 0 && !hasTyped && !isThere()) {
          hasTyped = true;
          socket.send(JSON.stringify({ _tag: "Input", data: `${line}\n` }));
        }
        if (isThere()) {
          resume(Effect.void);
        }
      });
      const gone = () => resume(Effect.fail({ _tag: "NotAnswered" }));
      socket.addEventListener("close", gone);
      socket.addEventListener("error", gone);
      return Effect.sync(() => socket.close());
    });
  const terminal = Effect.gen(function* () {
    const { projectId } = yield* newThread("= terminal");
    const shell = yield* patiently(
      loft["terminals.open"]({
        newId: crypto.randomUUID(),
        projectId: projectId satisfies ProjectId,
        environmentId: environment.id,
      }),
    );
    const type = (line: string, wanted: string) =>
      // The app leaves one as soon as its own connection finds that nobody answers.
      patiently(Effect.timeout(typed(shell.id, line, wanted), "10 seconds"));
    yield* type("echo before-$((40 + 2)); export KEPT=kept", "before-42");

    const finish = Effect.gen(function* () {
      yield* Effect.sleep("2 seconds");
      yield* type("echo after-$((40 + 2))-$KEPT", "after-42-kept");
      yield* type("", "before-42");
      yield* patiently(loft["terminals.close"]({ terminalId: shell.id }));
      return "";
    });
    return { finish };
  });

  /** A file of which a half is there as it happens. */
  const upload = Effect.gen(function* () {
    const bytes = new Uint8Array(3_000_000).map((_, nth) => (nth * 7919) % 251);
    const half = 1_500_000;
    const tus = { "tus-resumable": "1.0.0" };
    const part = { ...tus, "content-type": "application/offset+octet-stream" };
    const begun = yield* patiently(
      person.once("POST", "/api/uploads", {
        headers: {
          ...part,
          "upload-length": String(bytes.length),
          "upload-metadata": `filename ${Buffer.from("pears.bin").toString("base64")}`,
        },
        body: bytes.subarray(0, half),
      }),
    );
    const path = begun.header("location");

    const finish = Effect.gen(function* () {
      yield* Effect.sleep("2 seconds");
      const more = Effect.gen(function* () {
        const head = yield* person.once("HEAD", path, { headers: tus });
        const offset = Number(head.header("upload-offset"));
        if (head.status !== 200) {
          return yield* Effect.die(new Error(`An upload that was begun answers ${head.status}`));
        }
        if (offset < bytes.length) {
          const sent = yield* person.once("PATCH", path, {
            headers: { ...part, "upload-offset": String(offset) },
            body: bytes.subarray(offset),
          });
          return sent.status;
        }
        return 204;
      });
      yield* wait(patiently(more), (status) => status === 204);
      const { bytes: back } = yield* patiently(person.once("GET", `/api/attachments/${path.split("/").at(-1) ?? ""}`));
      yield* Buffer.compare(back, bytes) === 0 ? Effect.void : find(`A file came back as another one: ${path}`);
      return `from ${half} of ${bytes.length}`;
    });
    return { finish };
  });

  const authenticator = yield* makeAuthenticator({ counts: false });
  const challenge = Effect.flatMap(person.post("/api/auth/challenge", {}), ({ bytes }) =>
    Effect.orDie(decodeChallenge(Buffer.from(bytes).toString())),
  );
  const addPasskey = Effect.gen(function* () {
    const credential = yield* authenticator.create((yield* challenge).challenge, person.origin);
    const { status } = yield* person.post("/api/auth/passkeys", { name: "Key", credential });
    yield* status === 204 ? Effect.void : find(`A passkey was not added: ${status}`);
  });
  const signIn = Effect.succeed({
    finish: Effect.gen(function* () {
      yield* Effect.sleep("2 seconds");
      const tries = yield* Ref.make(0);
      const attempt = Effect.gen(function* () {
        yield* Ref.update(tries, (count) => count + 1);
        const given = yield* authenticator.get((yield* challenge).challenge, person.origin);
        return (yield* person.post("/api/auth/sign-in/passkey", given)).status;
      });
      const status = yield* patiently(attempt);
      yield* status === 204 ? Effect.void : find(`A passkey was refused: ${status}`);
      return `${yield* Ref.get(tries)} tries`;
    }),
  });

  /** What no job looks at: threads that say they work, or have something that no agent has heard, and why that may be. */
  const leftOver = Effect.gen(function* () {
    const left = yield* sql<{ id: string; state: string; unheard: number; lease: string }>`
      SELECT t.id::text, t.state, (
        SELECT count(*)::int FROM thread_inbox i WHERE i.thread_id = t.id AND i.delivered_at IS NULL
      ) AS unheard, coalesce((
        SELECT 'epoch ' || l.epoch || ', over in ' || round(extract(epoch FROM l.expires_at - ${databaseNow})) || ' s'
        FROM thread_leases l WHERE l.thread_id = t.id
      ), 'none') AS lease
      FROM threads t WHERE t.state = 'running' OR t.id IN (SELECT thread_id FROM thread_inbox WHERE delivered_at IS NULL)
    `;
    yield* Effect.forEach(
      left,
      (one) => find(`${one.id} is ${one.state}, has ${one.unheard} messages to hear, and its lease is ${one.lease}`),
      { discard: true },
    );
  });

  /** A round of its own: nothing is found yet, and commands wait until `happens`. */
  const newRound = Effect.fn("Work.newRound")(function* () {
    yield* Ref.set(findings, []);
    yield* Ref.set(checks, []);
    yield* Ref.set(gate, `${machine.home}/${word("gate")}`);
  });
  const happens = Effect.flatMap(Ref.get(gate), (file) => fs.writeFileString(file, ""));
  /** How many threads each server works on. */
  const shares = Effect.map(
    sql<{ count: number }>`
      SELECT count(*)::int AS count FROM threads t JOIN thread_leases l ON l.thread_id = t.id AND l.expires_at > ${databaseNow}
      WHERE t.state = 'running' GROUP BY l.holder ORDER BY l.holder
    `,
    (all) => all.map(({ count }) => count),
  );
  const verify = Effect.gen(function* () {
    yield* Effect.flatMap(
      Ref.get(checks),
      Effect.forEach((check) => check, { discard: true }),
    );
    yield* leftOver;
    const others = yield* sql<{ text: string }>`
      SELECT DISTINCT head->>'text' AS text FROM items WHERE kind = 'Failure' AND head->>'text' NOT IN (${BROKEN_OFF}, ${STOPPED_AGAIN})
    `;
    yield* Effect.forEach(others, ({ text }) => find(`A thread failed: ${text}`), { discard: true });
  });

  /** Whether both servers run a plugin: each request comes to the next one. */
  const isEverywhere = Effect.fn("Work.isEverywhere")(function* (id: PluginId) {
    const plugins = loft["plugins.watch"]().pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
    const seen = yield* Effect.all([patiently(plugins), patiently(plugins)]);
    const isRunning = seen.every((all) => all.some((one) => one.id === id && one.state._tag === "Running"));
    yield* isRunning ? Effect.void : find(`The plugin ${id} does not run at both servers`);
  });

  const jobs: Readonly<Record<JobName, Job>> = {
    chat,
    command,
    steps,
    subagents,
    answer,
    question,
    automation,
    terminal,
    upload,
    signIn,
  };
  return { jobs, addPasskey, newRound, happens, shares, verify, isEverywhere, find, findings };
});
export type Work = Effect.Success<ReturnType<typeof makeWork>>;
