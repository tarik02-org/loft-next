import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { Server } from "../src/address.ts";
import { AppUpdates } from "../src/AppUpdates.ts";
import { APP_MENU, FOLLOWS, GO, HEEDS_APP_MENU, HEEDS_MENUS, MENU, REFUSED, TELL } from "../src/channels.ts";
import { OpenChromium } from "../src/contract.ts";
import { AppEvent } from "../src/electron/ElectronApp.ts";
import { MenuChosen } from "../src/electron/ElectronMenu.ts";
import { NotificationEvent } from "../src/electron/ElectronNotifications.ts";
import { WindowEvent } from "../src/electron/ElectronWindow.ts";
import type { Sender } from "../src/hearing.ts";
import { readKept, writeKept } from "../src/Kept.ts";
import { LICENSES_PAGE } from "../src/pages.ts";
import { partitionOf } from "../src/partition.ts";
import { shell } from "../src/shell.ts";
import { makeElectron } from "./standIns.ts";

const HOME = Server.make("https://loft.example.com");
const NAS = Server.make("http://nas:4400");
const NOTHING = {
  servers: [],
  pinnedServers: [],
  lastUsed: [],
  askOnLaunch: true,
  mode: "dark",
  pins: [],
  place: null,
  local: null,
  appUpdates: "tell",
  appTried: null,
  reopen: [],
  onboarding: null,
} as const;
const KNOWN = { ...NOTHING, servers: [HOME] } as const;
const connecting = (server: Server, isOpenWell = false) => JSON.stringify({ server, isOpenWell });
const THREAD = "/threads/00000000-0000-4000-8000-000000000001";

type Electron = ReturnType<typeof makeElectron>;
const from = (electron: Electron, address: string): Sender => ({
  contents: electron.windows.at(-1)?.window.contents ?? 0,
  origin: new URL(address).origin,
  address,
  isWholePage: true,
});
const addresses = ({ windows }: Electron) => windows.map(({ loaded }) => loaded.at(-1));
const shown = (electron: Electron, isSo: (found: ReadonlyArray<string | undefined>) => boolean) =>
  waitUntil("windows with the right pages", isSo)(Effect.sync(() => addresses(electron)));

/** Starts the shell with what it has kept, does something with it, and ends it; answers with what it has kept then. */
const running = (
  {
    kept,
    args,
    pins = {},
    isMac = false,
    prepare,
    ...others
  }: Pick<Parameters<typeof makeElectron>[0], "appUpdates"> & {
    readonly isMac?: boolean;
    readonly kept?: Parameters<typeof writeKept>[0];
    readonly args?: Array<string>;
    /** With which keys servers answer TLS as it starts, and say that they are Loft. */
    readonly pins?: Readonly<Record<string, string>>;
    /** What else is so before it starts. */
    readonly prepare?: (electron: Electron) => void;
  },
  use: (electron: Electron) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectoryScoped();
    if (kept !== undefined) {
      yield* fs.writeFileString(`${folder}/shell.json`, writeKept(kept));
    }
    const electron = makeElectron({ folder, isMac, ...others, ...(args === undefined ? {} : { args }) });
    for (const [origin, pin] of Object.entries(pins)) {
      electron.pins.set(origin, pin);
      electron.answers.set(`${origin}/api/health`, Response.json({ status: "ready" }));
    }
    prepare?.(electron);
    const isPrepared = yield* Latch.make();
    const program = yield* shell(Effect.asVoid(isPrepared.open)).pipe(
      Effect.scoped,
      Effect.provide(electron.layer),
      Effect.forkChild,
    );
    yield* isPrepared.await;
    yield* shown(electron, ({ length }) => length > 0);
    yield* use(electron);
    yield* electron.tellApp(AppEvent.Ending());
    yield* Fiber.join(program);
    return readKept(yield* fs.readFileString(`${folder}/shell.json`).pipe(Effect.orElseSucceed(() => "")));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.live("asks for a server first, opens the one that answers, and remembers it", () =>
  Effect.gen(function* () {
    const kept = yield* running({}, (electron) =>
      Effect.gen(function* () {
        expect(addresses(electron)).toEqual(["loft-shell://pages/"]);
        const page = from(electron, "loft-shell://pages/");
        const look = JSON.parse(yield* electron.say("look", "null", page));
        expect(look).toMatchObject({ servers: [], failed: null, offered: null, onboarding: null });
        // Nobody answers there yet.
        const refused = JSON.parse(yield* electron.say("connect", connecting(HOME), page));
        expect(refused).toEqual({ reason: "unreachable", detail: "ERR_CONNECTION_REFUSED" });
        electron.answers.set(`${HOME}/api/health`, Response.json({ status: "ready" }));
        expect(yield* electron.say("connect", connecting(HOME), page)).toBe("null");
        // The app is there in place of the page.
        expect(addresses(electron)).toEqual([`${HOME}/`]);
        expect(electron.windows[0]?.options.isFrameless).toBe(true);
      }),
    );
    expect(kept).toMatchObject({ servers: [HOME], place: { width: 900 } });
  }),
);

it.live("answers only its own page, and only what its contract has", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const app = from(electron, `${HOME}/`);
      expect(yield* electron.say("look", "null", app)).toBe("refused");
      expect(yield* electron.say("forget", JSON.stringify(HOME), app)).toBe("refused");
      yield* electron.say(TELL, '{"_tag":"OtherServer"}', app);
      const page = from(electron, "loft-shell://pages/");
      expect(yield* electron.say("connect", '{"server":"file:///etc","isOpenWell":true}', page)).toBe("refused");
      expect(yield* electron.say("connect", "3", page)).toBe("refused");
    }),
  ),
);

it.live("tells what is wrong in place of an app that does not come, and goes on to the same place", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      expect(addresses(electron)).toEqual([HOME]);
      yield* electron.happen(WindowEvent.Failed({ address: `${HOME}${THREAD}`, said: "ERR_CERT_DATE_INVALID" }));
      expect(addresses(electron)).toEqual(["loft-shell://pages/"]);
      const page = from(electron, "loft-shell://pages/");
      expect(JSON.parse(yield* electron.say("look", "null", page))).toMatchObject({
        failed: { server: HOME, problem: { reason: "certificate" } },
      });
      electron.answers.set(`${HOME}/api/health`, Response.json({ status: "ready" }));
      yield* electron.say("connect", connecting(HOME), page);
      expect(addresses(electron)).toEqual([`${HOME}${THREAD}`]);
    }),
  ),
);

it.live("goes where links lead, and only offers a server that nobody has connected to", () =>
  running({ kept: KNOWN, args: ["--flag", `loft://loft.example.com${THREAD}`] }, (electron) =>
    Effect.gen(function* () {
      expect(addresses(electron)).toEqual([`${HOME}${THREAD}`]);
      const link = AppEvent.LinkOpened({ url: "loft://loft.example.com/projects/one" });
      yield* electron.tellApp(link);
      yield* shown(electron, ([app]) => app === `${HOME}/projects/one`);
      // An app that goes there by itself is not loaded again.
      yield* electron.say(FOLLOWS, "true", from(electron, `${HOME}/projects/one`));
      yield* electron.tellApp(AppEvent.LinkOpened({ url: `loft://loft.example.com${THREAD}` }));
      yield* waitUntil("the app is told where to go", (noted: ReadonlyArray<string>) =>
        noted.includes(`${GO} "${THREAD}"`),
      )(Effect.sync(() => electron.noted));
      expect(addresses(electron)).toEqual([`${HOME}/projects/one`]);
      const other = AppEvent.LinkOpened({ url: "loft://other.example/" });
      yield* electron.tellApp(other);
      yield* shown(electron, ([, page]) => page === "loft-shell://pages/");
      expect(addresses(electron)).toEqual([`${HOME}/projects/one`, "loft-shell://pages/"]);
      const look = yield* electron.say("look", "null", from(electron, "loft-shell://pages/"));
      expect(JSON.parse(look)).toMatchObject({ offered: "other.example" });
    }),
  ),
);

it.live("forgets a server only once nobody is signed in there any more", () =>
  Effect.gen(function* () {
    const forgetting = (isStuck: boolean) =>
      running({ kept: KNOWN }, (electron) =>
        Effect.gen(function* () {
          if (isStuck) {
            electron.stuck.add(partitionOf(HOME));
          }
          yield* electron.happen(WindowEvent.Failed({ address: HOME, said: "ERR_CERT_DATE_INVALID" }));
          const page = from(electron, "loft-shell://pages/");
          expect(yield* electron.say("forget", JSON.stringify(HOME), page)).toBe(isStuck ? "refused" : "null");
          expect(electron.noted.includes(`forgot ${partitionOf(HOME)}`)).toBe(!isStuck);
        }),
      );
    // It is still in the list, so that one can try again.
    expect((yield* forgetting(true)).servers).toEqual([HOME]);
    expect((yield* forgetting(false)).servers).toEqual([]);
  }),
);

it.live("hears a window's page only while it is the server's own", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const app = from(electron, `${HOME}/`);
      const unread = '{"_tag":"Unread","count":3}';
      yield* electron.say(TELL, unread, { ...app, origin: "https://evil.example" });
      yield* electron.say(TELL, unread, { ...app, isWholePage: false });
      expect(electron.noted).not.toContain("unread 3");
      yield* electron.say(TELL, unread, app);
      expect(electron.noted).toContain("unread 3");
    }),
  ),
);

it.live("asks before the window of the app goes", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.sync(() => {
      expect(electron.windows.at(-1)?.options.beforeLeaving?.(`${HOME}${THREAD}`)).toBeDefined();
    }),
  ),
);

it.live("signs in at a service in the system's browser, and finishes in the page that began", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const app = from(electron, `${HOME}/`);
      const signInAt = (address: string) => electron.say(TELL, JSON.stringify({ _tag: "SignInAt", address }), app);
      yield* signInAt("https://git.example/login");
      yield* signInAt("file:///etc/passwd");
      expect(electron.noted.filter((what) => what.startsWith("outside"))).toEqual([
        "outside https://git.example/login",
      ]);
      expect(addresses(electron)).toEqual([HOME]);
      yield* electron.tellApp(AppEvent.LinkOpened({ url: "loft://loft.example.com/sign-in/service?code=c&state=s" }));
      yield* shown(electron, ([at]) => at === `${HOME}/api/connections/callback?code=c&state=s`);
      // Nobody has begun one at a server that this shell does not know, so the code is not kept for it.
      const ups = electron.noted.filter((what) => what === "up").length;
      yield* electron.tellApp(AppEvent.LinkOpened({ url: "loft://other.example/sign-in/service?code=c&state=s" }));
      yield* waitUntil(
        "the window to come up",
        (count: number) => count > ups,
      )(Effect.sync(() => electron.noted.filter((what) => what === "up").length));
      expect(addresses(electron)).toHaveLength(1);
    }),
  ),
);

it.live("hands the way back to a page that goes on with it by itself, which stays as it is", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const app = from(electron, `${HOME}/`);
      yield* electron.say(FOLLOWS, "true", app);
      const address = "https://git.example/login";
      yield* electron.say(TELL, JSON.stringify({ _tag: "SignInAt", address }), app);
      yield* electron.tellApp(AppEvent.LinkOpened({ url: "loft://loft.example.com/sign-in/service?code=c&state=s" }));
      const told = `${GO} "/api/connections/callback?code=c&state=s"`;
      yield* waitUntil("the page to be told", (is: boolean) => is)(Effect.sync(() => electron.noted.includes(told)));
      expect(addresses(electron)).toEqual([HOME]);
    }),
  ),
);

it.live("trusts servers without encryption from its start on, and starts anew for a new one", () =>
  Effect.gen(function* () {
    yield* running({ kept: { ...KNOWN, servers: [HOME, NAS] } }, (electron) =>
      Effect.sync(() => {
        expect(electron.noted.slice(0, 3)).toEqual([`trusts ${NAS}`, "mode dark", "ready"]);
      }),
    );
    const kept = yield* running({}, (electron) =>
      Effect.gen(function* () {
        electron.answers.set(`${NAS}/api/health`, Response.json({ status: "ready" }));
        const page = from(electron, "loft-shell://pages/");
        // First it says what that means.
        const told = JSON.parse(yield* electron.say("connect", connecting(NAS), page));
        expect(told).toMatchObject({ reason: "open" });
        expect(electron.noted.some((what) => what.startsWith("restart"))).toBe(false);
        yield* electron.say("connect", connecting(NAS, true), page);
        expect(electron.noted.some((what) => what.startsWith("restart"))).toBe(true);
      }),
    );
    expect(kept.servers).toEqual([NAS]);
  }),
);

const OVER_TLS = "https://nas:4400";

it.live("opens a server without a certificate over TLS, by the key that it met first", () =>
  Effect.gen(function* () {
    const kept = yield* running({ pins: { [OVER_TLS]: "b25l" } }, (electron) =>
      Effect.gen(function* () {
        const page = from(electron, "loft-shell://pages/");
        expect(yield* electron.say("connect", connecting(NAS), page)).toBe("null");
        expect(addresses(electron)).toEqual([`${OVER_TLS}/`]);
        expect(electron.noted).toContain(`takes b25l in ${partitionOf(NAS)}`);
        expect(electron.noted.some((what) => what.startsWith("restart"))).toBe(false);
        // Its page is heard, and a link by the address that people know stays in the app.
        yield* electron.say(TELL, '{"_tag":"Unread","count":3}', from(electron, `${OVER_TLS}/`));
        expect(electron.noted).toContain("unread 3");
        yield* electron.happen(WindowEvent.Asked({ address: `${NAS}${THREAD}` }));
        expect(addresses(electron)).toContain(`${OVER_TLS}${THREAD}`);
      }),
    );
    expect(kept).toMatchObject({ servers: [NAS], pins: [{ server: NAS, pin: "b25l" }] });

    // Somebody else answers there later.
    const after = yield* running({ kept, pins: { [OVER_TLS]: "dHdv" } }, (electron) =>
      Effect.gen(function* () {
        expect(electron.noted.filter((what) => what.startsWith("takes"))).toEqual([
          `takes b25l in ${partitionOf(NAS)}`,
        ]);
        yield* electron.happen(WindowEvent.Failed({ address: `${OVER_TLS}/`, said: "ERR_CERT_AUTHORITY_INVALID" }));
        const page = from(electron, "loft-shell://pages/");
        expect(JSON.parse(yield* electron.say("look", "null", page))).toMatchObject({
          failed: { server: NAS, problem: { reason: "anotherKey" } },
        });
        // Only a person can say that this is well. Chromium holds to what it has refused, until it begins anew.
        yield* electron.say("forget", JSON.stringify(NAS), page);
        yield* electron.say("connect", connecting(NAS), page);
        expect(electron.noted.some((what) => what.startsWith("restart"))).toBe(true);
      }),
    );
    expect(after.pins).toEqual([{ server: NAS, pin: "dHdv" }]);
  }),
);

it.live("knows a server by the key that came after the one before", () =>
  Effect.gen(function* () {
    const before = { ...KNOWN, servers: [NAS], pins: [{ server: NAS, pin: "b25l" }] };
    const after = yield* running({ kept: before }, (electron) =>
      Effect.gen(function* () {
        yield* electron.nexts.get(partitionOf(NAS))?.("dHdv") ?? Effect.void;
        electron.answers.set(`${OVER_TLS}/api/health`, Response.json({ status: "ready" }));
        yield* electron.say(TELL, '{"_tag":"OtherServer"}', from(electron, `${OVER_TLS}/`));
        const page = from(electron, "loft-shell://pages/");
        expect(yield* electron.say("connect", connecting(NAS), page)).toBe("null");
        expect(electron.noted.some((what) => what.startsWith("restart"))).toBe(false);
      }),
    );
    expect(after.pins).toEqual([{ server: NAS, pin: "dHdv" }]);
  }),
);

it.live("goes over to the key of a server that had none, and only if that is Loft", () =>
  Effect.gen(function* () {
    const before = { ...KNOWN, servers: [NAS] };
    const after = yield* running({ kept: before, pins: { [OVER_TLS]: "b25l" } }, (electron) =>
      Effect.sync(() => {
        expect(addresses(electron)).toEqual([OVER_TLS]);
      }),
    );
    expect(after.pins).toEqual([{ server: NAS, pin: "b25l" }]);
    const without = yield* running({ kept: before }, (electron) =>
      Effect.sync(() => {
        expect(addresses(electron)).toEqual([NAS]);
      }),
    );
    expect(without.pins).toEqual([]);
  }),
);

it.live("forgets a server with all that is of it", () =>
  Effect.gen(function* () {
    const kept = yield* running({ kept: KNOWN }, (electron) =>
      Effect.gen(function* () {
        yield* electron.say(TELL, '{"_tag":"OtherServer"}', from(electron, `${HOME}/`));
        const page = from(electron, "loft-shell://pages/");
        expect(yield* electron.say("forget", JSON.stringify(HOME), page)).toBe("null");
        expect(addresses(electron)).toEqual(["loft-shell://pages/"]);
        expect(electron.noted).toContain("forgot persist:https_loft.example.com");
      }),
    );
    expect(kept.servers).toEqual([]);
  }),
);

const noticeOf = (id: string, more: { readonly tag?: string; readonly path?: string } = {}) => ({
  id,
  tag: id,
  title: `Thread ${id}`,
  body: "Finished",
  path: THREAD,
  ...more,
});
const tellAll = (electron: Electron, all: ReadonlyArray<ReturnType<typeof noticeOf>> | null) =>
  electron.say(TELL, JSON.stringify({ _tag: "Told", all }), from(electron, `${HOME}/`));

it.live("shows what is new of what the app has, and takes away what is not there any more", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const shownNow = () => [...electron.notifications.values()].map(({ title }) => title);
      // The person has just opened the app, where they see it.
      yield* tellAll(electron, [noticeOf("old")]);
      expect(shownNow()).toEqual([]);
      yield* tellAll(electron, [noticeOf("old"), noticeOf("one"), noticeOf("two")]);
      expect(shownNow()).toEqual(["Thread one", "Thread two"]);
      yield* tellAll(electron, [noticeOf("two"), noticeOf("three")]);
      expect(shownNow()).toEqual(["Thread two", "Thread three"]);
      yield* tellAll(electron, null);
      expect(shownNow()).toEqual([]);
    }),
  ),
);

it.live("goes on without a window while notifications are wanted, and comes back by its sign", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const isOnlyHidden = () => electron.windows[0]?.options.isOnlyHidden?.();
      expect([isOnlyHidden(), electron.tray()]).toEqual([false, undefined]);
      yield* tellAll(electron, []);
      expect(isOnlyHidden()).toBe(true);
      electron.putAway.add(electron.windows[0]?.window.contents ?? 0);
      yield* electron.newWindow;
      yield* electron.tray() ?? Effect.void;
      expect(electron.noted.at(-1)).toBe("up");
      expect(electron.putAway.size).toBe(0);
      yield* electron.windows[1]?.window.close ?? Effect.void;
      yield* tellAll(electron, null);
      expect([isOnlyHidden(), electron.tray()]).toEqual([false, undefined]);
    }),
  ),
);

const PICTURE = `${HOME}/api/attachments/picture`;
it.live("restores the main app placement through the picker with a picture still open", () => {
  const place = { x: 90, y: 120, width: 1100, height: 825, isMaximized: true };
  return running({ kept: { ...KNOWN, place } }, (electron) =>
    Effect.gen(function* () {
      const app = from(electron, `${HOME}/`);
      yield* electron.happen(WindowEvent.Asked({ address: PICTURE }));
      yield* electron.say(TELL, '{"_tag":"OtherServer"}', app);
      expect(addresses(electron)).toEqual(["loft-shell://pages/", PICTURE]);
      const [picker] = electron.windows;
      electron.answers.set(`${HOME}/api/health`, Response.json({ status: "ready" }));
      const page = { ...from(electron, "loft-shell://pages/"), contents: picker?.window.contents ?? 0 };
      expect(yield* electron.say("connect", connecting(HOME), page)).toBe("null");
      expect(electron.windows[0]?.options).toMatchObject({
        x: place.x,
        y: place.y,
        width: place.width,
        height: place.height,
      });
      expect(electron.noted.filter((what) => what === "maximize")).toHaveLength(2);
    }),
  );
});

it.live("leaves the app alone where a picture that has a window of its own is gone", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      yield* electron.happen(WindowEvent.Asked({ address: PICTURE }));
      expect(addresses(electron)).toEqual([HOME, PICTURE]);
      expect(electron.windows.map(({ options }) => options.isFrameless)).toEqual([true, false]);
      for (const status of [404, 503]) {
        yield* electron.happen(WindowEvent.Arrived({ address: PICTURE, status }));
      }
      expect(addresses(electron)).toEqual([HOME, PICTURE]);
    }),
  ),
);

it.live("goes by what a window has now, as the documentation leads back to the app in the same one", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      yield* tellAll(electron, []);
      const isOnlyHidden = () => electron.windows[0]?.options.isOnlyHidden?.();
      yield* electron.happen(WindowEvent.Arrived({ address: `${HOME}/docs/`, status: 200 }));
      expect(isOnlyHidden()).toBe(false);
      yield* electron.happen(WindowEvent.Arrived({ address: `${HOME}/`, status: 200 }));
      expect(isOnlyHidden()).toBe(true);
    }),
  ),
);

it.live("hides the app and not a picture beside it, which hears nothing", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      yield* tellAll(electron, []);
      yield* electron.happen(WindowEvent.Asked({ address: PICTURE }));
      expect(electron.windows.map(({ options }) => options.isOnlyHidden?.())).toEqual([true, false]);
      const [app] = electron.windows;
      yield* app?.window.close ?? Effect.void;
      // Nothing is told any more, so nothing says that it is.
      expect(addresses(electron)).toEqual([PICTURE]);
      expect(electron.tray()).toBeUndefined();
    }),
  ),
);

it.live("shows the app again that was put away, once it is not to notify any more", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const ups = () => electron.noted.filter((one) => one === "up").length;
      yield* tellAll(electron, []);
      const before = ups();
      yield* tellAll(electron, null);
      expect(ups()).toBe(before);
      yield* tellAll(electron, []);
      electron.putAway.add(electron.windows[0]?.window.contents ?? 0);
      yield* tellAll(electron, null);
      expect(ups()).toBe(before + 1);
    }),
  ),
);

it.live("goes where a notification leads that is pressed, and nowhere that no link may lead to", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      yield* tellAll(electron, []);
      yield* tellAll(electron, [noticeOf("one"), noticeOf("bad", { path: "@evil.example/" })]);
      yield* electron.notifications.get(`${HOME}/bad`)?.hear(NotificationEvent.Pressed()) ?? Effect.void;
      expect(addresses(electron)).toEqual([HOME]);
      yield* electron.notifications.get(`${HOME}/one`)?.hear(NotificationEvent.Pressed()) ?? Effect.void;
      expect(addresses(electron)).toEqual([`${HOME}${THREAD}`]);
    }),
  ),
);

it.live("tells the app where the system shows no notification", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const one = noticeOf("trial");
      yield* electron.say(TELL, JSON.stringify({ _tag: "Notify", one }), from(electron, `${HOME}/`));
      yield* (
        electron.notifications.get(`${HOME}/trial`)?.hear(NotificationEvent.Refused({ why: "Not allowed" })) ??
        Effect.void
      );
      expect(electron.noted).toContain(`${REFUSED} "Not allowed"`);
      // Nobody but the app has any shown.
      const stranger = from(electron, "https://evil.example/");
      yield* electron.say(TELL, JSON.stringify({ _tag: "Notify", one: noticeOf("spam") }), stranger);
      expect(electron.notifications.has(`${HOME}/spam`)).toBe(false);
    }),
  ),
);

it.live("opens one window with the licenses for the app, and those of Chromium for that window alone", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const app = from(electron, `${HOME}/`);
      const opened = electron.say(TELL, JSON.stringify({ _tag: "Licenses" }), app);
      yield* opened;
      yield* opened;
      expect(addresses(electron)).toEqual([HOME, LICENSES_PAGE]);
      const isOpened = () => electron.noted.includes("file /opt/loft/LICENSES.chromium.html");
      yield* Effect.exit(electron.say(OpenChromium.name, "null", app));
      expect(isOpened()).toBe(false);
      yield* electron.say(OpenChromium.name, "null", from(electron, LICENSES_PAGE));
      expect(isOpened()).toBe(true);
    }),
  ),
);

it.live("leaves the menus of texts to an app that draws them, and does what was chosen there", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const [app, stranger] = [from(electron, `${HOME}/`), from(electron, "https://elsewhere.example/")];
      const isDrawing = () => electron.windows[0]?.options.drawsMenus?.();
      expect(isDrawing()).toBe(false);
      yield* electron.say(HEEDS_MENUS, "true", stranger);
      expect(isDrawing()).toBe(false);
      yield* electron.say(HEEDS_MENUS, "true", app);
      expect(isDrawing()).toBe(true);

      const menu = { isField: true, can: ["paste" as const], misspelled: "keeperr", suggestions: ["keeper"] };
      yield* electron.happen(WindowEvent.MenuWanted({ menu }));
      expect(electron.noted).toContain(`${MENU} ${JSON.stringify(menu)}`);
      const chosen = '{"_tag":"Chosen","chosen":{"_tag":"Edit","edit":"paste"}}';
      yield* electron.say(TELL, chosen, stranger);
      expect(electron.noted.filter((what) => what.startsWith("chose"))).toEqual([]);
      yield* electron.say(TELL, chosen, app);
      expect(electron.noted).toContain('chose {"_tag":"Edit","edit":"paste"}');

      // The page that comes next has to ask again.
      yield* electron.happen(WindowEvent.Began());
      expect(isDrawing()).toBe(false);
    }),
  ),
);

const menuWith = (label: string) =>
  JSON.stringify({
    _tag: "AppMenu",
    menu: {
      menus: [
        {
          name: "Thread",
          parts: [{ _tag: "Command", id: "thread.pin", label, key: null, isEnabled: true, isChecked: null }],
        },
      ],
      dock: [],
    },
  });
const shownMenu = (electron: Electron) =>
  electron.menus().menus.flatMap(({ parts }) => parts.flatMap((part) => (part._tag === "Command" ? part.label : [])));

it.live("shows the menu of the window in front, and has that one do what is chosen", () =>
  running({ kept: KNOWN, isMac: true }, (electron) =>
    Effect.gen(function* () {
      const work = Server.make("https://work.example.com");
      electron.answers.set(`${work}/api/health`, Response.json({ status: "ready" }));
      const first = from(electron, HOME);
      yield* electron.newWindow;
      const picker = from(electron, "loft-shell://pages/");
      yield* electron.front(picker.contents);
      // It has no page that would say more.
      yield* electron.say(TELL, menuWith("Pin"), first);
      expect(shownMenu(electron)).toEqual([]);
      expect(electron.menus().menus.map(({ name }) => name)).toContain("File");

      yield* electron.say("connect", connecting(work), picker);
      const second = { ...from(electron, work) };
      yield* electron.front(second.contents);
      yield* electron.say(TELL, menuWith("Unpin"), { ...second, isWholePage: false });
      yield* electron.say(TELL, menuWith("Unpin"), { ...second, origin: "https://evil.example" });
      expect(shownMenu(electron)).toEqual([]);
      yield* electron.say(TELL, menuWith("Unpin"), second);
      expect(shownMenu(electron)).toEqual(["Unpin"]);
      expect(electron.menus().servers.find(({ isCurrent }) => isCurrent)?.origin).toBe(work);

      yield* electron.front(first.contents);
      expect(shownMenu(electron)).toEqual(["Pin"]);
      yield* electron.choose(MenuChosen.Command({ id: "thread.pin" }));
      expect(electron.noted.slice(-2)).toEqual(["up", `${APP_MENU} {"_tag":"Chosen","id":"thread.pin"}`]);

      // Another page begins, which may be older and say nothing.
      const [window] = electron.windows;
      yield* window?.options.hear(WindowEvent.Began(), window.window) ?? Effect.void;
      expect(shownMenu(electron)).toEqual([]);
    }),
  ),
);

it.live("does nothing to an app behind the documentation, and shows the window in which it opens a server", () =>
  running({ kept: { ...KNOWN, servers: [HOME, NAS], askOnLaunch: false }, isMac: true }, (electron) =>
    Effect.gen(function* () {
      const app = from(electron, HOME);
      yield* electron.say(TELL, menuWith("Pin"), app);
      yield* electron.happen(WindowEvent.Asked({ address: `${HOME}/docs/` }));
      yield* shown(electron, ({ length }) => length === 2);
      yield* electron.happen(WindowEvent.Arrived({ address: `${HOME}/docs/`, status: 200 }));
      yield* electron.front(electron.windows[1]?.window.contents);
      expect(shownMenu(electron)).toEqual([]);

      yield* electron.front(app.contents);
      expect(shownMenu(electron)).toEqual(["Pin"]);
      const ups = () => electron.noted.filter((what) => what === "up").length;
      const before = ups();
      yield* electron.choose(MenuChosen.Server({ origin: NAS }));
      yield* shown(electron, ([address]) => address?.startsWith(NAS) === true);
      expect(ups()).toBe(before + 1);
      yield* electron.front(electron.windows[0]?.window.contents);
      yield* electron.choose(MenuChosen.OtherServer());
      expect(ups()).toBe(before + 2);
    }),
  ),
);

it.live("has a page draw the menu that says so, and does only what the shell knows for it", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const app = from(electron, HOME);
      const isDrawing = () => electron.windows[0]?.options.drawsAppMenu?.();
      expect(isDrawing()).toBe(false);
      yield* electron.say(HEEDS_APP_MENU, "true", app);
      expect(isDrawing()).toBe(true);
      yield* electron.happen(WindowEvent.AppMenuWanted());
      expect(electron.noted.at(-1)).toBe(`${APP_MENU} {"_tag":"Asked"}`);

      yield* electron.say(TELL, '{"_tag":"Do","doing":"zoomIn"}', app);
      yield* electron.say(TELL, '{"_tag":"Do","doing":"erase"}', app);
      expect(electron.noted.filter((what) => what.startsWith("does"))).toEqual(["does zoomIn"]);
      yield* electron.say(TELL, '{"_tag":"Do","doing":"newWindow"}', app);
      expect(addresses(electron)).toEqual([HOME, "loft-shell://pages/"]);
    }),
  ),
);

it.live("goes to a saved server from the menu, also with no window open", () =>
  running({ kept: { ...KNOWN, servers: [HOME, NAS] }, isMac: true }, (electron) =>
    Effect.gen(function* () {
      yield* electron.front(electron.windows[0]?.window.contents);
      yield* electron.choose(MenuChosen.Server({ origin: NAS }));
      yield* shown(electron, ([address]) => address?.startsWith(NAS) === true);
      yield* electron.windows[0]?.window.close ?? Effect.void;
      yield* electron.front(undefined);
      yield* electron.choose(MenuChosen.Server({ origin: HOME }));
      yield* shown(electron, ([address]) => address?.startsWith(HOME) === true);
    }),
  ),
);

it.live("keeps pickers independent and switches only the window that asked", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const first = from(electron, HOME);
      const page = "loft-shell://pages/";
      electron.setMayLeave(false);
      yield* electron.newWindow;
      const second = from(electron, page);
      yield* electron.newWindow;
      const third = from(electron, page);
      yield* electron.say("forget", JSON.stringify(HOME), second);
      expect(electron.noted).not.toContain(`forgot ${partitionOf(HOME)}`);
      expect(addresses(electron)).toEqual([HOME, page, page]);

      const work = Server.make("https://work.example.com");
      for (const server of [HOME, work]) {
        electron.answers.set(`${server}/api/health`, Response.json({ status: "ready" }));
      }
      yield* electron.say("connect", connecting(work), second);
      yield* electron.say("connect", connecting(HOME), third);
      expect(addresses(electron)).toEqual([HOME, `${work}/`, `${HOME}/`]);
      expect(electron.windows.map(({ options }) => options.partition)).toEqual([
        partitionOf(HOME),
        partitionOf(work),
        partitionOf(HOME),
      ]);
      expect(yield* electron.say("look", "null", second)).toBe("refused");

      yield* electron.otherServer(first.contents);
      expect(addresses(electron)[0]).toBe(HOME);
      electron.setMayLeave(true);
      yield* electron.say(TELL, JSON.stringify({ _tag: "SwitchServer", server: work }), first);
      expect(addresses(electron)).toEqual([`${work}/`, `${work}/`, `${HOME}/`]);
      yield* electron.otherServer(electron.windows[0]?.window.contents ?? 0);
      expect(addresses(electron)).toEqual([page, `${work}/`, `${HOME}/`]);
      yield* electron.windows[1]?.window.close ?? Effect.void;
      expect(addresses(electron)).toEqual([page, `${HOME}/`]);
      expect(electron.osWindowsOpened()).toBe(3);
    }),
  ),
);

it.live("reopens on Mac activation after the last window closed", () =>
  running({ kept: KNOWN, isMac: true }, (electron) =>
    Effect.gen(function* () {
      yield* electron.newWindow;
      expect(addresses(electron)).toHaveLength(2);
      yield* electron.windows[1]?.window.close ?? Effect.void;
      yield* electron.windows[0]?.window.close ?? Effect.void;
      yield* electron.tellApp(AppEvent.Activated());
      yield* shown(electron, ([address]) => address === HOME);
      expect(electron.osWindowsOpened()).toBe(3);
    }),
  ),
);

it.live("keeps notifications with the same tag separate across servers", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      const first = from(electron, HOME);
      const work = Server.make("https://work.example.com");
      electron.answers.set(`${work}/api/health`, Response.json({ status: "ready" }));
      yield* electron.newWindow;
      yield* electron.say("connect", connecting(work), from(electron, "loft-shell://pages/"));
      const second = from(electron, work);
      for (const all of [[], [noticeOf("one")]]) {
        for (const sender of [first, second]) {
          yield* electron.say(TELL, JSON.stringify({ _tag: "Told", all }), sender);
        }
      }
      expect(electron.notifications.size).toBe(2);
      yield* electron.say(TELL, '{"_tag":"Unread","count":2}', first);
      yield* electron.say(TELL, '{"_tag":"Unread","count":3}', second);
      expect(electron.noted.at(-1)).toBe("unread 5");
      yield* electron.windows[0]?.window.close ?? Effect.void;
      expect(electron.notifications.size).toBe(1);
      expect(electron.noted.at(-1)).toBe("unread 3");
      expect(electron.windows[0]?.options.isOnlyHidden?.()).toBe(true);
    }),
  ),
);

it.live("does not silently restart other windows for a new unencrypted server", () =>
  running({ kept: KNOWN }, (electron) =>
    Effect.gen(function* () {
      electron.answers.set(`${NAS}/api/health`, Response.json({ status: "ready" }));
      yield* electron.newWindow;
      for (const agree of [false, true]) {
        electron.setConfirm(agree);
        electron.setMayLeave(!agree);
        yield* electron.say("connect", connecting(NAS, true), from(electron, "loft-shell://pages/"));
        expect(electron.noted.some((what) => what.startsWith("restart"))).toBe(false);
      }
      expect(addresses(electron)).toEqual([HOME, "loft-shell://pages/"]);
    }),
  ),
);

/** A newer app that is there at once, or after what the person does meanwhile. */
const newerApp = (meanwhile = () => undefined as void) => {
  const done: Array<string> = [];
  const note = (what: string) => Effect.sync(() => void done.push(what));
  const appUpdates = Layer.succeed(
    AppUpdates,
    AppUpdates.of({
      now: Effect.succeed({ version: "1", newer: "2", mode: "tell", step: null, part: null, problem: null }),
      changes: Stream.empty,
      begin: Effect.void,
      check: note("check"),
      choose: note,
      get: Effect.sync(() => {
        meanwhile();
        return true;
      }),
      replace: note("replace"),
      finish: note("finish"),
    }),
  );
  return { appUpdates, done };
};
const UPDATE = JSON.stringify({ _tag: "UpdateApp", doing: "update" });

it.live("starts again with a newer app, and has the windows where they were", () =>
  Effect.gen(function* () {
    const { appUpdates, done } = newerApp();
    const after = yield* running({ kept: KNOWN, appUpdates }, (electron) =>
      Effect.gen(function* () {
        yield* electron.say("connect", connecting(HOME), from(electron, "loft-shell://pages/"));
        electron.windows.at(-1)?.loaded.push(`${HOME}${THREAD}?settings=updates`);
        yield* electron.say(TELL, UPDATE, from(electron, `${HOME}/`));
        expect(done).toEqual(["replace"]);
      }),
    );
    expect(after.reopen).toEqual([{ server: HOME, path: `${THREAD}?settings=updates` }]);

    const next = yield* running({ kept: after }, (electron) =>
      Effect.asVoid(shown(electron, (all) => all.includes(`${HOME}${THREAD}?settings=updates`))),
    );
    expect(next.reopen).toEqual([]);
  }),
);

it.live("asks before it starts again if the person went on meanwhile", () =>
  Effect.gen(function* () {
    let press: (() => void) | undefined;
    const { appUpdates, done } = newerApp(() => {
      press?.();
    });
    const after = yield* running({ kept: KNOWN, appUpdates }, (electron) =>
      Effect.gen(function* () {
        ({ press } = electron);
        electron.setConfirm(false);
        yield* electron.say(TELL, UPDATE, from(electron, `${HOME}/`));
        expect(done).toEqual([]);
      }),
    );
    expect(after.reopen).toEqual([]);
    expect(done).toEqual(["finish"]);
  }),
);
