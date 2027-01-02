import { overTls } from "@loft/domain/ownTls";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { readAddress } from "./address.ts";
import type { Server } from "./address.ts";
import { checkServer } from "./checkServer.ts";
import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronSession } from "./electron/ElectronSession.ts";
import { pinOf, withoutServer, withPin } from "./Kept.ts";
import { KeptStore } from "./KeptStore.ts";
import { linkAmong, writeLink } from "./link.ts";
import type { Link } from "./link.ts";
import { isPermitted } from "./navigation.ts";
import { metBy, OWN } from "./pages.ts";
import { partitionOf } from "./partition.ts";
import type { Problem } from "./ServerProblem.ts";
import { Servers } from "./Servers.ts";
import { withoutUpdated } from "./updated.ts";

const OPEN: Problem = { reason: "open", detail: "No TLS at this address" };

const isPlain = (server: Server): boolean => {
  const address = readAddress(server);
  return address._tag === "Server" && address.isPlain;
};

export const makeServers = Effect.fn("makeServers")(function* () {
  const app = yield* ElectronApp;
  const session = yield* ElectronSession;
  const kept = yield* KeptStore;
  // Chromium withholds the clipboard, and the random IDs that the app cannot begin without, from pages that came
  // without encryption. A person who has a server in their own network that has none has been told what that means, so it
  // counts as any other. Chromium hears of it only before it begins: one that is connected to later needs another start.
  const before = yield* kept.now;
  const trusted = before.servers.filter((server) => isPlain(server) && pinOf(before, server) === undefined);

  /** The pins by which the pages of servers were opened since the start. Chromium holds to what it has refused by one. */
  const used = new Map<Server, string>();
  /** Those that were opened since the start, and are another Loft now. */
  const replaced = new Set<Server>();

  const askingAs = (partition: string) =>
    Layer.provide(
      FetchHttpClient.layer,
      Layer.sync(FetchHttpClient.Fetch, () => session.fetchIn(partition)),
    );
  /** Its pin: the one that is known, or that of whoever answers now, if this is the first time. */
  const meet = Effect.fnUntraced(function* (server: Server) {
    const known = pinOf(yield* kept.now, server);
    return known ?? (isPlain(server) ? yield* session.pinAt(overTls(server)) : undefined);
  });
  const askAt = Effect.fnUntraced(function* (server: Server, pin: string | undefined) {
    const origin = pin === undefined ? server : overTls(server);
    const partition = pin === undefined ? OWN : metBy(pin);
    if (pin !== undefined) {
      yield* session.trust(partition, { pin, from: server, to: origin, onNext: () => Effect.void });
    }
    yield* checkServer(origin).pipe(Effect.provide(askingAs(partition)));
    if (pin !== undefined) {
      yield* kept.change((now) => (pinOf(now, server) === undefined ? withPin(now, server, pin) : now));
    }
  });
  const problemOf = Effect.fnUntraced(function* (server: Server, { reason, detail }: Problem) {
    const isKnown = pinOf(yield* kept.now, server) !== undefined;
    return { reason: isKnown && reason === "certificate" ? ("anotherKey" as const) : reason, detail };
  });

  const told = Effect.match({
    onFailure: ({ reason, detail }: Problem): Problem | null => ({ reason, detail }),
    onSuccess: () => null,
  });
  const take = Effect.fn("Servers.take")(function* (server: Server, pin: string) {
    replaced.delete(server);
    const known = pinOf(yield* kept.now, server);
    const problem = yield* told(askAt(server, pin));
    if (problem !== null || known === undefined || known === pin) {
      return problem;
    }

    const unlike = yield* told(askAt(server, known));
    if (unlike !== null && unlike.reason !== "certificate") {
      return unlike;
    }
    if (unlike !== null && used.has(server)) {
      // Its windows could still write to the partition, so it is cleared after the start.
      replaced.add(server);
      return null;
    }
    if (unlike !== null) {
      yield* session.forget(partitionOf(server));
    } else if (used.has(server)) {
      used.set(server, pin);
    }
    yield* kept.change((now) => withPin(now, server, pin));
    return null;
  });

  const check = Effect.fn("Servers.check")(function* (server: Server, isOpenWell: boolean) {
    const pin = yield* meet(server);
    if (pin === undefined && isPlain(server) && !isOpenWell && !(yield* kept.now).servers.includes(server)) {
      const problem = yield* checkServer(server).pipe(
        Effect.match({ onFailure: ({ reason, detail }) => ({ reason, detail }), onSuccess: () => OPEN }),
        Effect.provide(askingAs(OWN)),
      );
      return problem;
    }
    return yield* askAt(server, pin).pipe(
      Effect.as(null),
      Effect.catchTag("ServerProblem", (problem) => problemOf(server, problem)),
    );
  });

  const prepare = Effect.fn("Servers.prepare")(function* (server: Server) {
    const isKnown = pinOf(yield* kept.now, server) !== undefined;
    const pin = yield* meet(server);
    if (!isKnown && pin !== undefined) {
      // It was connected to before it had a key. That is kept once it is sure that Loft has it.
      yield* Effect.ignore(askAt(server, pin));
    }
    const origin = pin === undefined ? server : overTls(server);
    if (pin !== undefined && !used.has(server)) {
      used.set(server, pin);
      yield* session.trust(partitionOf(server), {
        pin,
        from: server,
        to: origin,
        // The one before is good for nothing any more, whoever has it.
        onNext: (next) =>
          Effect.suspend(() => {
            used.set(server, next);
            return kept.change((now) => withPin(now, server, next));
          }),
      });
    }
    yield* session.guard(partitionOf(server), (permission, asker, isWholePage) =>
      isPermitted(permission, asker, isWholePage, origin),
    );
    return origin;
  });

  const forget = Effect.fn("Servers.forget")((server: Server) =>
    // The other way round, a failure would leave the sign-in there, and no server in the list to forget again.
    Effect.andThen(
      session.forget(partitionOf(server)),
      kept.change((now) => withoutServer(now, server)),
    ),
  );

  const needsRestart = Effect.fn("Servers.needsRestart")((server: Server) =>
    Effect.map(kept.now, (now) => {
      const pin = pinOf(now, server);
      return pin === undefined
        ? isPlain(server) && !trusted.includes(server)
        : replaced.has(server) || (used.has(server) && used.get(server) !== pin);
    }),
  );

  const restart = Effect.fn("Servers.restart")(function* (link: Link | undefined) {
    const others = withoutUpdated(yield* app.args).filter((one) => linkAmong([one]) === undefined);
    yield* app.restart([...others, ...(link === undefined ? [] : [writeLink(link)])]);
  });

  return Servers.of({ take, check, prepare, problemOf, forget, trusted, needsRestart, restart });
});

export const ServersLive = Layer.effect(Servers, makeServers());
