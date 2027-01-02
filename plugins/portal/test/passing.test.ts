import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as NodeWS from "@effect/platform-node/NodeWS";
import Undici from "@effect/platform-node/Undici";
import { expect, layer } from "@effect/vitest";
import { waitFor } from "@loft/domain/testing/waiting";
import { createServer } from "@loft/utils/adapters/NodeHttp";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Socket from "effect/socket/Socket";

import type { Portal } from "../src/Portal.ts";
import { makeAnswering } from "../src/server/answering.ts";
import { Portals } from "../src/server/Portals.ts";
import { PortalStore } from "../src/server/PortalStore.ts";
import { HOW_FAR } from "../src/server/waking.ts";
import {
  ASLEEP,
  craftOf,
  DOMAIN,
  HOME,
  POLICY,
  PortalsHere,
  shown,
  sleeper,
  STUDIO,
  unavailable,
  wanted,
} from "./portalHost.ts";

const PAGE = { accept: "text/html" };

/** On a free port of this machine. */
const listening = () => NodeHttpServer.layer(createServer, { port: 0, host: "127.0.0.1" });
const portOf = Effect.map(HttpServer.HttpServer, ({ address }) => ("port" in address ? address.port : 0));

/** A dev server: what it has heard, and what became of what was broken off. */
class DevServer extends Context.Service<
  DevServer,
  {
    readonly port: number;
    /** The stream was given up. */
    readonly streamOver: Deferred.Deferred<void>;
    /** An upload has begun, and broke off. */
    readonly uploadBegan: Deferred.Deferred<void>;
    readonly uploadOver: Deferred.Deferred<void>;
  }
>()("@loft/plugin-portal/test/DevServer") {}

const DevServerLive = Layer.unwrap(
  Effect.gen(function* () {
    const [streamOver, uploadBegan, uploadOver] = [
      yield* Deferred.make<void>(),
      yield* Deferred.make<void>(),
      yield* Deferred.make<void>(),
    ];
    const heard = Effect.gen(function* () {
      const { headers, method, url } = yield* HttpServerRequest.HttpServerRequest;
      return HttpServerResponse.jsonUnsafe({
        method,
        url,
        // As they are: Effect hides those with secrets where it writes them itself.
        headers: { ...headers },
      });
    });
    const Routes = Layer.mergeAll(
      HttpRouter.add("GET", "/heard", heard),
      HttpRouter.add(
        "GET",
        "/away",
        Effect.map(HttpServerRequest.HttpServerRequest, ({ headers }) =>
          HttpServerResponse.redirect(`http://${headers["host"]}/heard?from=away`),
        ),
      ),
      HttpRouter.add("GET", "/elsewhere", HttpServerResponse.redirect("https://tides.example/")),
      HttpRouter.add(
        "GET",
        "/events",
        HttpServerResponse.stream(
          Stream.concat(Stream.succeed(new TextEncoder().encode("data: high\n\n")), Stream.never).pipe(
            Stream.ensuring(Deferred.succeed(streamOver, undefined)),
          ),
          { contentType: "text/event-stream" },
        ),
      ),
      HttpRouter.add(
        "POST",
        "/upload",
        Effect.gen(function* () {
          const { stream } = yield* HttpServerRequest.HttpServerRequest;
          const size = yield* stream.pipe(
            Stream.tap(() => Deferred.succeed(uploadBegan, undefined)),
            Stream.runFold(
              () => 0,
              (sum, { length }) => sum + length,
            ),
            Effect.onError(() => Deferred.succeed(uploadOver, undefined)),
          );
          return HttpServerResponse.text(String(size));
        }),
      ),
      HttpRouter.add(
        "GET",
        "/ws",
        Effect.gen(function* () {
          const { headers, upgrade } = yield* HttpServerRequest.HttpServerRequest;
          const socket = yield* upgrade;
          const hear = yield* Socket.readerString(socket);
          const { write } = yield* socket.writer;
          yield* write(JSON.stringify([headers["host"], headers["origin"], headers["cookie"]]));
          yield* hear.pipe(
            Effect.flatMap(Effect.forEach((text) => write(`heard ${text}`))),
            Effect.forever,
            Effect.ignore,
          );
          return HttpServerResponse.empty();
        }).pipe(Effect.scoped),
      ),
    );
    return HttpRouter.serve(Routes, { disableLogger: true, disableListenLog: true }).pipe(
      Layer.merge(
        Layer.effect(
          DevServer,
          Effect.map(portOf, (port) => ({ port, streamOver, uploadBegan, uploadOver })),
        ),
      ),
      Layer.provide(listening()),
    );
  }),
);

/** A dev server that answers a request with these bytes, whatever Node would say of them. Its port. */
const answeringWith = Effect.fnUntraced(function* (bytes: string) {
  const { address, run } = yield* NodeSocketServer.make({ host: "127.0.0.1", port: 0 });
  const answer = Effect.fnUntraced(function* (socket: Socket.Socket) {
    const pull = yield* Socket.readerBytes(socket);
    const { write } = yield* socket.writer;
    yield* pull;
    yield* write(bytes);
    // Until whoever asked is gone.
    return yield* Effect.forever(pull);
  }, Effect.scoped);
  yield* Effect.forkScoped(run(answer));
  return "port" in address ? address.port : 0;
});

/** Where portals answer. */
class Door extends Context.Service<Door, { readonly port: number }>()("@loft/plugin-portal/test/Door") {}
const DoorLive = Layer.unwrap(
  Effect.gen(function* () {
    yield* Effect.orDie((yield* PortalStore).setDomain(DOMAIN));
    const answer = yield* makeAnswering();
    const App = HttpServer.serve(
      Effect.gen(function* () {
        const { headers } = yield* HttpServerRequest.HttpServerRequest;
        const host = headers["host"] ?? "";
        return yield* answer(host, host.slice(0, -DOMAIN.length - 1));
      }).pipe(Effect.interruptible),
    );
    return Layer.merge(
      App,
      Layer.effect(
        Door,
        Effect.map(portOf, (port) => ({ port })),
      ),
    ).pipe(Layer.provide(listening()));
  }),
);

const opened = Effect.fnUntraced(function* (more: Parameters<typeof wanted>[0] = {}) {
  const { port } = yield* DevServer;
  const target = { _tag: "Port", environmentId: STUDIO.id, port } as const;
  return yield* (yield* Portals).open(wanted({ target, audience: "everybody", ...more }));
});

/** Asks a portal, as the proxy before Loft passes it on. */
const request = Effect.fnUntraced(function* (
  { url }: Pick<Portal, "url">,
  path: string,
  {
    headers = {},
    ...options
  }: Omit<NonNullable<Parameters<typeof Undici.request>[1]>, "headers"> & {
    readonly headers?: Record<string, string>;
  } = {},
) {
  const { port } = yield* Door;
  const { host } = new URL(url);
  return yield* Effect.promise((signal) =>
    Undici.request(`http://127.0.0.1:${port}${path}`, { signal, ...options, headers: { host, ...headers } }),
  );
});
const asked = Effect.fnUntraced(function* (...given: Parameters<typeof request>) {
  const { statusCode, headers, body } = yield* request(...given);
  const cookie = [headers["set-cookie"] ?? []].flat().join("\n");
  return { status: statusCode, headers, cookie, text: yield* Effect.promise(() => body.text()) };
});
const shownBy = ({ cookie }: { readonly cookie: string }) => cookie.split(";")[0] ?? "";

/** A portal to the sandbox that sleeps, and what a browser shows there that was let in. */
const asleepFor = Effect.fnUntraced(function* (audience: "me" | "link", port = 1) {
  const portal = yield* opened({ target: { _tag: "Port", environmentId: ASLEEP.id, port }, audience });
  const way = new URL(audience === "link" ? portal.url : yield* (yield* Portals).enter(portal.label, "/"));
  const cookie = shownBy(yield* asked(portal, `${way.pathname}${way.search}`));
  Object.assign(sleeper, { asked: 0, isAwake: false, closedFor: 0 });
  return { portal, cookie };
});
/** What the page is told first, which its script draws. */
const firstIn = ({ text }: { readonly text: string }) =>
  JSON.parse(/<script id="now" type="application\/json">(.*?)<\/script>/.exec(text)?.[1] ?? "null");

const All = Layer.mergeAll(DevServerLive, DoorLive, NodeHttpClient.layerUndici).pipe(Layer.provideMerge(PortalsHere));

layer(All, { excludeTestServices: true })("a portal", (it) => {
  it.effect("has the dev server hear a request as from its own machine, and who really asked", () =>
    Effect.gen(function* () {
      const portal = yield* opened();
      const { port } = yield* DevServer;
      const headers = { cookie: "a=1; __Host-loft-portal=ours; b=2", origin: new URL(portal.url).origin };
      const answer = yield* asked(portal, "/heard?tide=high", { headers });
      expect([answer.status, answer.headers["x-robots-tag"]]).toEqual([200, "noindex"]);
      expect(JSON.parse(answer.text)).toMatchObject({
        url: "/heard?tide=high",
        headers: {
          host: `localhost:${port}`,
          "x-forwarded-host": new URL(portal.url).host,
          "x-forwarded-proto": "https",
          cookie: "a=1; b=2",
          origin: headers.origin,
        },
      });
    }),
  );

  it.effect("leads on by its own address, and leaves those of others", () =>
    Effect.gen(function* () {
      const portal = yield* opened();
      const [own, other] = [yield* asked(portal, "/away"), yield* asked(portal, "/elsewhere")];
      expect(own.headers["location"]).toBe(new URL("/heard?from=away", portal.url).href);
      expect(other.headers["location"]).toBe("https://tides.example/");
    }),
  );

  // Each has ended Loft: Node throws as it writes the head, where nobody catches it.
  it.effect.each([
    { what: "trailers beside a length", head: "200 OK\r\ntrailer: grpc-status", status: 200 },
    { what: "words that no head may have", head: "200 high\u0001tide", status: 200 },
    { what: "a status that there is not", head: "099 Odd", status: 502 },
  ])("passes on an answer with $what", ({ head, status }) =>
    Effect.gen(function* () {
      const port = yield* answeringWith(`HTTP/1.1 ${head}\r\ncontent-length: 4\r\n\r\nhigh`);
      const portal = yield* opened({ target: { _tag: "Port", environmentId: STUDIO.id, port } });
      const answer = yield* asked(portal, "/").pipe(waitFor("the answer"));
      expect([answer.status, answer.text]).toEqual([status, "high"]);
    }),
  );

  it.effect("passes on what a WebSocket says, both ways, with the origin that the dev server knows", () =>
    Effect.gen(function* () {
      const portal = yield* opened({ audience: "link" });
      const { port } = yield* DevServer;
      const { host, origin } = new URL(portal.url);
      const door = yield* Door;
      const cookie = shownBy(yield* asked(portal, new URL(portal.url).pathname));
      const socketWith = (headers: Record<string, string>) =>
        Effect.acquireRelease(
          Effect.sync(
            () => new NodeWS.WebSocket(`ws://127.0.0.1:${door.port}/ws`, { headers: { host, origin, ...headers } }),
          ),
          (socket) => Effect.sync(() => socket.terminate()),
        );
      const refused = yield* socketWith({});
      yield* Effect.callback<void>((resume) => {
        refused.on("error", () => resume(Effect.void));
      }).pipe(waitFor("the one without the link to be refused"));
      const socket = yield* socketWith({ cookie: `${cookie}; a=1` });
      const said: Array<string> = [];
      yield* Effect.callback<void>((resume) => {
        socket.addEventListener("message", ({ data }) => {
          said.push(typeof data === "string" ? data : "bytes");
          if (said.length === 1) {
            socket.send("low");
          } else {
            resume(Effect.void);
          }
        });
      }).pipe(waitFor("both to have said something"));
      expect(said).toEqual([JSON.stringify([`localhost:${port}`, `http://localhost:${port}`, "a=1"]), "heard low"]);
    }),
  );

  it.effect("shows what a stream without an end has said at once, and ends it as the visitor goes", () =>
    Effect.gen(function* () {
      const portal = yield* opened();
      const { streamOver } = yield* DevServer;
      const { body } = yield* request(portal, "/events");
      const first = yield* Effect.promise(() => body[Symbol.asyncIterator]().next()).pipe(waitFor("the first event"));
      expect(String(first.value)).toBe("data: high\n\n");
      body.destroy();
      yield* Deferred.await(streamOver).pipe(waitFor("the dev server to hear that nobody listens"));
    }),
  );

  it.effect("tells the dev server of an upload that broke off, and takes the next one", () =>
    Effect.gen(function* () {
      const portal = yield* opened();
      const { uploadBegan, uploadOver } = yield* DevServer;
      const http = yield* HttpClient.HttpClient;
      const { port } = yield* Door;
      const upload = HttpClientRequest.post(`http://127.0.0.1:${port}/upload`).pipe(
        HttpClientRequest.setHeader("host", new URL(portal.url).host),
        HttpClientRequest.bodyStream(Stream.concat(Stream.succeed(new Uint8Array(1000)), Stream.never)),
      );
      const uploading = yield* Effect.forkChild(http.execute(upload), { startImmediately: true });
      yield* Deferred.await(uploadBegan).pipe(waitFor("the upload to begin"));
      yield* Fiber.interrupt(uploading);
      yield* Deferred.await(uploadOver).pipe(waitFor("the dev server to hear that it broke off"));
      const whole = yield* asked(portal, "/upload", { method: "POST", body: new Uint8Array(3_000_000) });
      expect(whole.text).toBe("3000000");
    }),
  );

  it.effect("ends what goes on through it once it is closed", () =>
    Effect.gen(function* () {
      const portal = yield* opened();
      const { body } = yield* request(portal, "/events");
      const over = yield* Effect.forkChild(Effect.exit(Effect.tryPromise(() => body.text())), {
        startImmediately: true,
      });
      yield* (yield* Portals).close(portal.id);
      yield* Effect.asVoid(Fiber.join(over)).pipe(waitFor("the stream to end"));
      expect((yield* asked(portal, "/heard")).status).toBe(404);
    }),
  );

  it.effect("lets in whoever has the link, and shows others neither the page nor the way", () =>
    Effect.gen(function* () {
      const portal = yield* opened({ audience: "link" });
      const door = new URL(portal.url).pathname;
      const [page, script] = [yield* asked(portal, "/heard", { headers: PAGE }), yield* asked(portal, "/heard")];
      expect([page.status, page.text.includes("need this page's link"), script.status]).toEqual([403, true, 401]);
      const let1 = yield* asked(portal, `${door}?to=${encodeURIComponent("/heard?x=1")}`);
      expect([let1.status, let1.headers["location"]]).toEqual([302, "/heard?x=1"]);
      expect(let1.cookie).toMatch(/^__Host-loft-portal=\S+; .*Path=\/; .*HttpOnly; Secure; SameSite=Lax/);
      const seen = yield* asked(portal, "/heard", { headers: { cookie: shownBy(let1) } });
      const elsewhere = yield* asked(yield* opened({ audience: "link" }), "/heard", {
        headers: { cookie: shownBy(let1) },
      });
      const wrong = yield* asked(portal, `${door}0`, { headers: PAGE });
      const away = yield* asked(portal, `${door}?to=${encodeURIComponent("//tides.example/")}`);
      expect([seen.status, elsewhere.status, wrong.status, away.headers["location"]]).toEqual([200, 401, 403, "/"]);
    }),
  );

  it.effect("sends the person over to Loft, and lets them in with the word that they come back with", () =>
    Effect.gen(function* () {
      const portal = yield* opened({ audience: "me" });
      const { headers } = yield* asked(portal, "/heard?x=1", { headers: PAGE });
      const over = new URL(String(headers["location"]));
      expect([over.origin, over.pathname]).toEqual([HOME, "/tabs/portal/enter"]);
      const { label, path } = JSON.parse(over.searchParams.get("of") ?? "");
      const way = new URL(yield* (yield* Portals).enter(label, path));
      const back = yield* asked(portal, `${way.pathname}${way.search}`);
      expect(back.headers["location"]).toBe("/heard?x=1");
      const seen = yield* asked(portal, "/heard", { headers: { cookie: shownBy(back) } });
      const again = yield* asked(portal, `${way.pathname}${way.search}`);
      expect([seen.status, again.status, again.cookie]).toEqual([200, 403, ""]);
    }),
  );

  it.effect("says plainly that nobody listens, that the environment sleeps, and that there is no such portal", () =>
    Effect.gen(function* () {
      const nobody = yield* opened({ target: { _tag: "Port", environmentId: STUDIO.id, port: 1 } });
      const asleep = yield* opened({ target: { _tag: "Port", environmentId: ASLEEP.id, port: 5173 } });
      const none = { url: `https://none-abcde.${DOMAIN}/` };
      const answers = yield* Effect.forEach([nobody, asleep, none], (portal) => asked(portal, "/", { headers: PAGE }));
      expect(answers.map(({ status, text }) => [status, /<h1>(.*?)<\/h1>/.exec(text)?.[1]])).toEqual([
        [502, "Nothing is running on port 1"],
        [503, "The environment behind this page is asleep"],
        [404, "There's no open portal at this address"],
      ]);
      // Strangers may come there, who are not told whose it is.
      expect(answers.filter(({ text }) => /loft|<svg/i.test(text))).toEqual([]);
    }),
  );

  it.effect("wakes the sandbox for who loads a page, and opens that once its server takes connections", () =>
    Effect.gen(function* () {
      const { portal, cookie } = yield* asleepFor("link", (yield* DevServer).port);
      const isReady = yield* Deferred.make<void>();
      sleeper.wakes = Effect.as(Deferred.await(isReady), { _tag: "Awake" });
      sleeper.closedFor = 2;
      const page = yield* asked(portal, "/heard?tide=high", { headers: { ...PAGE, cookie } });
      expect([page.status, sleeper.asked, firstIn(page)._tag]).toEqual([503, 1, "Waits"]);
      const howFar = yield* Effect.forkChild(asked(portal, HOW_FAR, { headers: { cookie } }), {
        startImmediately: true,
      });
      yield* Deferred.succeed(isReady, undefined);
      const { text } = yield* Fiber.join(howFar).pipe(waitFor("the page to hear that its sandbox is awake"));
      expect([JSON.parse(text), sleeper.closedFor]).toEqual([{ _tag: "Opens" }, 0]);
      const there = yield* asked(portal, "/heard?tide=high", { headers: { ...PAGE, cookie } });
      expect([there.status, JSON.parse(there.text).url]).toEqual([200, "/heard?tide=high"]);
    }),
  );

  const ARCHIVED = {
    _tag: "Stops",
    says: "The sandbox behind this page was archived",
    why: "Its server has to be started again.",
  };
  it.effect.each([
    {
      what: "that all places are taken, and waits for one",
      wakes: Effect.succeed({ _tag: "Full" } as const),
      me: expect.objectContaining({ _tag: "Waits", says: "Waiting for a free place" }),
      link: expect.objectContaining({ _tag: "Waits", says: "Waiting for a free place" }),
    },
    {
      what: "that it was archived, and where it is to who may go there",
      wakes: Effect.succeed({ _tag: "Archived" } as const),
      me: { ...ARCHIVED, link: { says: "Open it in Loft", to: `${HOME}/sandboxes?row=${ASLEEP.id}` } },
      link: ARCHIVED,
    },
    {
      what: "why it did not wake, and no stranger what the person's servers are called",
      wakes: Effect.fail(unavailable("Unreachable", "nimbus says </script>")),
      me: expect.objectContaining({ _tag: "Stops", why: "Nimbus says </script>." }),
      link: expect.objectContaining({ _tag: "Stops", why: "It didn't wake up." }),
    },
  ])("says at once $what", ({ wakes, me, link }) =>
    Effect.gen(function* () {
      for (const [audience, says] of [["me", me] as const, ["link", link] as const]) {
        const { portal, cookie } = yield* asleepFor(audience);
        sleeper.wakes = wakes;
        const page = yield* asked(portal, "/", { headers: { ...PAGE, cookie } });
        const later = yield* asked(portal, HOW_FAR, { headers: { cookie } });
        expect([page.status, firstIn(page), JSON.parse(later.text)]).toEqual([503, says, says]);
      }
    }),
  );

  it.effect("wakes nothing for everybody, for who was not let in, or for what asks in the background", () =>
    Effect.gen(function* () {
      const { portal, cookie } = yield* asleepFor("link");
      const target = { _tag: "Port", environmentId: ASLEEP.id, port: 5173 } as const;
      const open = yield* opened({ target });
      const answers = [
        yield* asked(open, "/", { headers: PAGE }),
        yield* asked(open, HOW_FAR),
        yield* asked(portal, HOW_FAR),
        yield* asked(portal, "/news", { headers: { cookie } }),
        // An open page that fetches HTML, as Turbo does for a link under the pointer.
        yield* asked(portal, "/news", { headers: { ...PAGE, cookie, "sec-fetch-mode": "cors" } }),
        yield* asked(portal, "/", { method: "POST", body: "x", headers: { ...PAGE, cookie } }),
      ];
      expect(answers.map(({ status, headers }) => [status, headers["retry-after"]])).toEqual([
        [503, "5"],
        [503, "5"],
        [401, undefined],
        [503, "5"],
        [503, "5"],
        [503, "5"],
      ]);
      expect(sleeper.asked).toBe(0);
    }),
  );

  it.effect("shows a craft as it was shown last, with its policy, and nothing else at its address", () =>
    Effect.gen(function* () {
      const craft = craftOf("<h1>one</h1>");
      const target = { _tag: "Craft", craftId: craft.id } as const;
      const portal = yield* (yield* Portals).open(wanted({ target, audience: "everybody" }));
      const first = yield* asked(portal, "/?from=mail", { headers: PAGE });
      expect([first.status, first.text]).toEqual([200, "<h1>one</h1>"]);
      expect(first.headers).toMatchObject({
        "content-security-policy": POLICY,
        "content-type": "text/html; charset=utf-8",
        "x-robots-tag": "noindex",
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
      });
      shown.pages.set(craft.id, { ...craft, html: "<h1>two</h1>" });
      expect((yield* asked(portal, "/", { headers: PAGE })).text).toBe("<h1>two</h1>");
      const others = [
        yield* asked(portal, "/api/auth", { headers: PAGE }),
        yield* asked(portal, "/", { method: "POST", body: "x" }),
      ];
      expect(others.map(({ status }) => status)).toEqual([404, 404]);
      // It is deleted while somebody has it open, and they load it again.
      shown.pages.delete(craft.id);
      expect((yield* asked(portal, "/", { headers: PAGE })).status).toBe(404);
    }),
  );

  it.effect("shows a craft only to whom it is for", () =>
    Effect.gen(function* () {
      const craft = craftOf("<h1>ours</h1>");
      const target = { _tag: "Craft", craftId: craft.id } as const;
      const portals = yield* Portals;
      const [mine, linked] = [
        yield* portals.open(wanted({ target, audience: "me" })),
        yield* portals.open(wanted({ target, audience: "link" })),
      ];
      const [toLoft, refused] = [
        yield* asked(mine, "/", { headers: PAGE }),
        yield* asked(linked, "/", { headers: PAGE }),
      ];
      expect([toLoft.status, refused.status]).toEqual([302, 403]);
      expect(`${toLoft.text}${refused.text}`).not.toContain("ours");
      const entered = yield* asked(linked, new URL(linked.url).pathname, { headers: PAGE });
      const seen = yield* asked(linked, "/", { headers: { ...PAGE, cookie: shownBy(entered) } });
      expect([seen.status, seen.text]).toEqual([200, "<h1>ours</h1>"]);
    }),
  );
});
