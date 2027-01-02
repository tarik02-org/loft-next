import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { Server } from "../src/address.ts";
import { COMPUTER, HEEDS_COMPUTER, TELL } from "../src/channels.ts";
import { AppEvent } from "../src/electron/ElectronApp.ts";
import type { Sender } from "../src/hearing.ts";
import { writeKept } from "../src/Kept.ts";
import type { Kept } from "../src/Kept.ts";
import { LinkAnswer } from "../src/linkAnswers.ts";
import { shell } from "../src/shell.ts";
import { ThisComputer } from "../src/ThisComputer.ts";
import { makeElectron } from "./standIns.ts";

const decodeAnswers = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(LinkAnswer)));

const HOME = Server.make("https://loft.example.com");
const WORD = "k3ep-9fqd";
const RULES = { folders: [{ path: "/home/kim/work", access: "write" }], network: "off", sites: [] } as const;
const state = (change: Partial<Extract<LinkAnswer, { readonly type: "state" }>> = {}): LinkAnswer => ({
  type: "state",
  protocol: 1,
  server: HOME,
  name: "studio",
  key: "a key",
  link: { state: "connected" },
  rules: RULES,
  tickets: [],
  running: [],
  ...change,
});
const NONE: LinkAnswer = { type: "none", protocol: 1 };

type Electron = ReturnType<typeof makeElectron>;
const senderAt = (electron: Electron, index: number, address: string): Sender => ({
  contents: electron.windows.at(index)?.window.contents ?? 0,
  origin: new URL(address).origin,
  address,
  isWholePage: true,
});

type Whose = Pick<Kept, "pins"> & { readonly server: Server; readonly origin: string };
const NAS = Server.make("http://nas:4400");
/** One that has no certificate, and is known by its key. */
const PINNED: Whose = { server: NAS, pins: [{ server: NAS, pin: "b25l" }], origin: "https://nas:4400" };

/** The shell with the app of a server open, and Loft Link that answers so. */
const running = (
  use: (electron: Electron, app: Sender) => Effect.Effect<void, never, ThisComputer>,
  status: LinkAnswer = NONE,
  { server, pins, origin }: Whose = { server: HOME, pins: [], origin: HOME },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    yield* fs.writeFileString(
      `${folder}/shell.json`,
      writeKept({
        servers: [server],
        pinnedServers: [],
        lastUsed: [],
        askOnLaunch: true,
        mode: "system",
        pins,
        place: null,
        local: null,
        appUpdates: "tell",
        appTried: null,
        reopen: [],
        onboarding: null,
      }),
    );
    const electron = makeElectron({ folder });
    electron.link.answers.set("status", [status]);
    const isPrepared = yield* Latch.make();
    yield* Effect.gen(function* () {
      const program = yield* Effect.forkChild(Effect.scoped(shell(Effect.asVoid(isPrepared.open))));
      yield* isPrepared.await;
      yield* Effect.sync(() => electron.windows.length).pipe(waitUntil("the app", (count) => count > 0));
      yield* use(electron, senderAt(electron, 0, `${origin}/environments`));
      yield* electron.tellApp(AppEvent.Ending());
      yield* Fiber.join(program);
    }).pipe(Effect.provide(electron.layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const ask = (electron: Electron, name: string, input: unknown, from: Sender) =>
  Effect.map(electron.say(name, JSON.stringify(input), from), (said) => (said === "refused" ? said : JSON.parse(said)));
const openFor = (electron: Electron, app: Sender, word: string | null = WORD) =>
  electron.say(TELL, JSON.stringify({ _tag: "ThisComputer", word }), app);
const own = (electron: Electron) => senderAt(electron, 1, "loft-shell://pages/#computer");

it.live("has a page ask for the window, which is for the server that the shell knows it by", () =>
  running((electron, app) =>
    Effect.gen(function* () {
      yield* electron.say(
        TELL,
        JSON.stringify({ _tag: "ThisComputer", word: WORD, server: "https://bank.example.com" }),
        app,
      );
      expect(electron.windows.map(({ loaded }) => loaded.at(-1))).toEqual([HOME, "loft-shell://pages/#computer"]);
      expect(yield* ask(electron, "computer/look", null, own(electron))).toEqual({
        server: HOME,
        now: null,
        problem: null,
        openWay: null,
        closes: true,
        home: "/home/kim",
      });
      // However often it asks, there is one, and nothing is done by that.
      yield* openFor(electron, app);
      yield* openFor(electron, app, null);
      expect(electron.windows).toHaveLength(2);
      expect(electron.link.asked.map(([what]) => what)).not.toContain("connect");
      // A page of another server in its place has no say.
      yield* openFor(electron, { ...app, origin: "https://bank.example.com" });
      expect(electron.windows).toHaveLength(2);
    }),
  ),
);

it.live("answers the window and nobody else", () =>
  running((electron, app) =>
    Effect.gen(function* () {
      yield* openFor(electron, app);
      const asks = [
        ["computer/look", null],
        ["computer/folder", null],
        ["computer/save", { rules: RULES, taken: [], mayEnd: true, anyway: false }],
        ["computer/remove", null],
      ] as const;
      for (const [name, input] of asks) {
        expect([name, yield* ask(electron, name, input, app)]).toEqual([name, "refused"]);
      }
      // Nor does the window get what is only for the page on which servers are chosen.
      expect(yield* ask(electron, "look", null, own(electron))).toBe("refused");
      expect(electron.link.asked.map(([what]) => what)).not.toContain("remove");
    }),
  ),
);

it.live("connects the computer with what was chosen, and tells the page that it is one of its own", () =>
  running((electron, app) =>
    Effect.gen(function* () {
      yield* electron.say(HEEDS_COMPUTER, "true", app);
      expect(electron.noted).toContain(`${COMPUTER} ${JSON.stringify({ protocol: 1, belongs: "nowhere", key: null })}`);
      yield* openFor(electron, app);
      const page = own(electron);
      // As the program says it, which knows what a home folder has to have closed.
      const folders = [
        { path: "/home/kim", access: "read" },
        { path: "/home/kim/.ssh", access: "none" },
      ] as const;
      electron.link.answers.set("chosen", [{ type: "chosen", folders }]);
      expect(yield* ask(electron, "computer/folder", null, page)).toEqual({ _tag: "Chosen", folders });
      expect(electron.link.asked).toContainEqual(["chosen", "/home/kim/work"]);
      const words = "Loft Link keeps its own files there";
      electron.link.answers.set("chosen", [{ type: "problem", words }]);
      expect(yield* ask(electron, "computer/folder", null, page)).toEqual({ _tag: "Problem", words });
      electron.link.answers.set("connect", [state({ link: { state: "away" } }), state()]);
      electron.link.answers.set("status", [NONE]);
      const saving = yield* Effect.forkChild(
        ask(electron, "computer/save", { rules: RULES, taken: [], mayEnd: false, anyway: false }, page),
      );
      expect(yield* Fiber.join(saving)).toEqual({ _tag: "Done" });
      expect(electron.link.asked).toContainEqual([
        "connect",
        HOME,
        "--rules",
        JSON.stringify(RULES),
        "--invitation",
        WORD,
      ]);
      expect(electron.windows).toHaveLength(1);

      electron.link.answers.set("status", [state()]);
      yield* electron.say(HEEDS_COMPUTER, "true", app);
      expect(electron.noted.at(-1)).toBe(
        `${COMPUTER} ${JSON.stringify({ protocol: 1, belongs: "here", key: "a key" })}`,
      );
    }),
  ),
);

it.live("connects the computer by the key of a Loft without a certificate, and warns of nothing", () =>
  running(
    (electron, app) =>
      Effect.gen(function* () {
        yield* openFor(electron, app);
        const page = own(electron);
        electron.link.answers.set("way", [{ type: "open", words: "Others could be on the way" }]);
        expect(yield* ask(electron, "computer/look", null, page)).toMatchObject({ server: NAS, openWay: null });
        electron.link.answers.set("connect", [state({ server: NAS })]);
        yield* ask(electron, "computer/save", { rules: RULES, taken: [], mayEnd: false, anyway: false }, page);
        const connected = electron.link.asked.filter(([what]) => what === "connect");
        expect(connected).toEqual([
          ["connect", NAS, "--rules", JSON.stringify(RULES), "--invitation", WORD, "--pin", "b25l"],
        ]);
      }),
    NONE,
    PINNED,
  ),
);

it.live("says that others could be on the way before anything is added, and goes that way if the person wants to", () =>
  running((electron, app) =>
    Effect.gen(function* () {
      const words = "Without HTTPS, anyone on the network path could run commands on this computer";
      electron.link.answers.set("way", [{ type: "open", words }]);
      electron.link.answers.set("connect", [state()]);
      yield* openFor(electron, app, null);
      const page = own(electron);
      expect(yield* ask(electron, "computer/look", null, page)).toMatchObject({ now: null, openWay: words });
      expect(electron.link.asked).toContainEqual(["way", HOME]);
      yield* ask(electron, "computer/save", { rules: RULES, taken: [], mayEnd: false, anyway: true }, page);
      expect(electron.link.asked).toContainEqual([
        "connect",
        HOME,
        "--rules",
        JSON.stringify(RULES),
        "--without-https",
      ]);
    }),
  ),
);

it.live("ends commands only once the person was asked, and says a code where Loft wants one", () =>
  running(
    (electron, app) =>
      Effect.gen(function* () {
        yield* openFor(electron, app, null);
        const page = own(electron);
        electron.link.answers.set("rules", [{ type: "wouldEnd", commands: 2 }]);
        expect(
          yield* ask(electron, "computer/save", { rules: RULES, taken: [], mayEnd: false, anyway: false }, page),
        ).toEqual({
          _tag: "WouldEnd",
          commands: 2,
        });
        expect(electron.link.asked.at(-1)).not.toContain("--yes");
        expect(electron.windows).toHaveLength(2);
        electron.link.answers.set("rules", [{ type: "done" }]);
        yield* ask(electron, "computer/save", { rules: RULES, taken: [], mayEnd: true, anyway: false }, page);
        expect(electron.link.asked.findLast(([what]) => what === "rules")).toContain("--yes");
        expect(electron.windows).toHaveLength(1);

        electron.link.answers.set("status", [NONE]);
        electron.link.answers.set("connect", [state({ link: { state: "pairing", code: "NO2L-MOQ4" } })]);
        yield* openFor(electron, app);
        expect(
          yield* ask(
            electron,
            "computer/save",
            { rules: RULES, taken: [], mayEnd: false, anyway: false },
            own(electron),
          ),
        ).toEqual({
          _tag: "Code",
          code: "NO2L-MOQ4",
        });
      }),
    state(),
  ),
);

it.live(
  "gives what was chosen to the Loft of the window that it was chosen in, also if another one comes meanwhile",
  () =>
    running((electron, app) =>
      Effect.gen(function* () {
        yield* openFor(electron, app);
        const page = own(electron);
        electron.link.answers.set("connect", [state()]);
        const isSlow = yield* Latch.make();
        electron.link.before = isSlow.await;
        const before = electron.link.asked.length;
        const saving = yield* Effect.forkChild(
          ask(electron, "computer/save", { rules: RULES, taken: [], mayEnd: false, anyway: false }, page),
        );
        yield* Effect.sync(() => electron.link.asked.length).pipe(waitUntil("Loft Link asked", (now) => now > before));
        yield* (yield* ThisComputer).open(Server.make("https://other.example.com"), "abcd-efgh");
        yield* isSlow.open;
        yield* Fiber.join(saving);
        const connected = electron.link.asked.filter(([what]) => what === "connect");
        expect(connected).toEqual([["connect", HOME, "--rules", JSON.stringify(RULES), "--invitation", WORD]]);
        // That window is gone, and the other one chooses for itself.
        expect(
          yield* ask(electron, "computer/save", { rules: RULES, taken: [], mayEnd: false, anyway: false }, page),
        ).toBe("refused");
      }),
    ),
);

it.live("changes nothing of a computer that belongs to another Loft, and tells the page no more than that", () =>
  Effect.gen(function* () {
    const other = "https://other.example.com";
    yield* running(
      (electron, app) =>
        Effect.gen(function* () {
          yield* electron.say(HEEDS_COMPUTER, "true", app);
          const told = electron.noted.findLast((one) => one.startsWith(COMPUTER));
          expect(told).toBe(`${COMPUTER} ${JSON.stringify({ protocol: 1, belongs: "elsewhere", key: null })}`);
          yield* openFor(electron, app);
          const page = own(electron);
          // The person sees which one, in the window alone.
          expect(yield* ask(electron, "computer/look", null, page)).toMatchObject({
            server: HOME,
            now: { server: other },
          });
          expect(
            yield* ask(electron, "computer/save", { rules: RULES, taken: [], mayEnd: true, anyway: false }, page),
          ).toEqual({
            _tag: "Problem",
            words: `This computer is connected to ${other}`,
          });
          expect(electron.link.asked.map(([what]) => what)).not.toContain("rules");
        }),
      state({ server: other }),
    );
  }),
);

it.live(
  "has agents read what a person drops on a page of the Loft that the computer belongs to, and takes it away",
  () =>
    running(
      (electron, app) =>
        Effect.gen(function* () {
          const film = "/home/kim/film.mov";
          const give = (path: string, from: Sender) => ask(electron, "app/give", path, from);
          electron.link.answers.set("give", [{ type: "given", path: film }]);
          expect(yield* give("/home/kim/link-to-film.mov", app)).toEqual({ _tag: "Given", path: film });
          // Something that was never a file, such as one that a page has made up.
          expect(yield* give("", app)).toMatchObject({ _tag: "NotGiven" });
          for (const from of [
            { ...app, origin: "https://bank.example.com" },
            { ...app, isWholePage: false },
          ]) {
            expect(yield* give("/home/kim/keys", from)).toBe("refused");
          }
          expect(electron.link.asked.filter(([what]) => what === "give")).toEqual([
            ["give", "/home/kim/link-to-film.mov"],
          ]);
          electron.link.answers.set("give", [
            { type: "problem", words: "Loft Link keeps its own files in this folder" },
          ]);
          expect(yield* give("/home/kim/.loft", app)).toEqual({
            _tag: "NotGiven",
            why: "Loft Link keeps its own files in this folder",
          });

          const takeBack = (mayEnd: boolean) => ask(electron, "app/take-back", { path: film, mayEnd }, app);
          electron.link.answers.set("take-back", [{ type: "wouldEnd", commands: 2 }]);
          expect(yield* takeBack(false)).toEqual({ _tag: "WouldEnd", commands: 2 });
          electron.link.answers.set("take-back", [{ type: "done" }]);
          expect(yield* takeBack(true)).toEqual({ _tag: "Taken" });
          expect(electron.link.asked.filter(([what]) => what === "take-back")).toEqual([
            ["take-back", film],
            ["take-back", film, "--yes"],
          ]);
        }),
      state(),
    ),
);

it.live("gives nothing of a computer that belongs to another Loft", () =>
  running(
    (electron, app) =>
      Effect.gen(function* () {
        electron.link.answers.set("give", [{ type: "given", path: "/home/kim/film.mov" }]);
        expect(yield* ask(electron, "app/give", "/home/kim/film.mov", app)).toMatchObject({ _tag: "NotGiven" });
        expect(electron.link.asked.map(([what]) => what)).not.toContain("give");
      }),
    state({ server: "https://other.example.com" }),
  ),
);

it.live("takes away in its window what was dropped, but for what is gone already", () =>
  running(
    (electron, app) =>
      Effect.gen(function* () {
        yield* openFor(electron, app, null);
        const page = own(electron);
        expect(yield* ask(electron, "computer/look", null, page)).toMatchObject({
          now: { tickets: [{ path: "/home/kim/film.mov" }] },
        });
        electron.link.answers.set("take-back", [{ type: "done" }]);
        electron.link.answers.set("rules", [{ type: "done" }]);
        const taken = ["/home/kim/film.mov", "/home/kim/gone.mov"];
        expect(
          yield* ask(electron, "computer/save", { rules: RULES, taken, mayEnd: false, anyway: false }, page),
        ).toEqual({ _tag: "Done" });
        expect(electron.link.asked.filter(([what]) => what === "take-back")).toEqual([
          ["take-back", "/home/kim/film.mov"],
        ]);
      }),
    state({ tickets: [{ path: "/home/kim/film.mov", waits: false }] }),
  ),
);

it.live("says nothing of the computer where the shell has no Loft Link", () =>
  running((electron, app) =>
    Effect.gen(function* () {
      electron.link.answers.clear();
      yield* electron.say(HEEDS_COMPUTER, "true", app);
      expect(electron.noted.at(-1)).toBe(`${COMPUTER} null`);
    }),
  ),
);

it.live("reads each answer of Loft Link as the example has it", () =>
  Effect.gen(function* () {
    const file = (yield* Path.Path).resolve(import.meta.dirname, "../../../crates/cli/protocol/answers.json");
    const text = yield* (yield* FileSystem.FileSystem).readFileString(file);
    const answers = yield* decodeAnswers(text);
    expect(new Set(answers.map(({ type }) => type))).toEqual(
      new Set(["state", "none", "done", "given", "chosen", "wouldEnd", "open", "problem"]),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
