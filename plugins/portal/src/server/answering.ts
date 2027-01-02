import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import { EnvironmentId } from "@loft/domain/Environment";
import type { CraftId } from "@loft/plugin-crafts/contract/CraftId";
import { Environments } from "@loft/plugin/server/Environments";
import { Hosts } from "@loft/plugin/server/Hosts";
import { PortClosed } from "@loft/plugin/server/PortConnection";
import * as JsonText from "@loft/utils/JsonText";
import * as UrlPath from "@loft/utils/UrlPath";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { ENTER, PLUGIN } from "../topics.ts";
import { makePassing } from "./NodePassing.ts";
import { Crafts } from "./Crafts.ts";
import { HEADERS, isForPage, isVisit, leadTo, pageInstead } from "./pages.ts";
import { DOOR, Portals } from "./Portals.ts";
import type { StoredPortal } from "./PortalStore.ts";
import { HOW_FAR, makeWaking } from "./waking.ts";

/** For a portal that nobody has given an end. */
const FOR_LONG = Duration.days(365);

/** What a browser shows that was let in, for this host alone. */
const cookieOf = (origin: string, { until }: Pick<StoredPortal, "until">) => {
  const secure = origin.startsWith("https:");
  return {
    name: secure ? "__Host-loft-portal" : "loft-portal",
    options: {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure,
      ...(until === null ? { maxAge: FOR_LONG } : { expires: DateTime.toDateUtc(DateTime.makeUnsafe(until)) }),
    } as const,
  };
};

const whyAway = ({ reason }: EnvironmentUnavailable): string =>
  reason._tag === "Asleep" || reason._tag === "Waking"
    ? "The environment behind this page is asleep"
    : "The environment behind this page can't be reached right now";

/** Answers requests for the host of a portal: lets in who may see it, and passes on what they ask. */
export const makeAnswering = Effect.fn("makeAnswering")(function* () {
  const portals = yield* Portals;
  const environments = yield* Environments;
  const crafts = yield* Crafts;
  const { home, originOf } = yield* Hosts;
  const waking = yield* makeWaking();
  const environmentOf = (id: EnvironmentId, port: number) =>
    Effect.catchTag(environments.get(id), "NotFound", () => new PortClosed({ port }));
  const pass = yield* makePassing((environmentId, port) =>
    Effect.flatMap(environmentOf(EnvironmentId.make(environmentId), port), (environment) =>
      environments.connect(environment, port),
    ),
  );

  /** All that there is of a craft is one page. */
  const craftOf = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest, id: CraftId) {
    const { method, url } = request;
    if (!["GET", "HEAD"].includes(method) || request.headers["upgrade"] !== undefined || !/^\/(?:\?|$)/.test(url)) {
      return pageInstead(request, 404, "Page not found");
    }
    const pages = yield* crafts.now;
    const page = pages && (yield* pages.page(id));
    return page === undefined
      ? pageInstead(request, 503, "This page can't be shown right now")
      : HttpServerResponse.text(page.html, {
          contentType: "text/html; charset=utf-8",
          headers: { ...HEADERS, "content-security-policy": page.policy, "x-content-type-options": "nosniff" },
        });
  });

  return Effect.fn("Portal.answer")(function* (host: string, label: string) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const portal = yield* portals.at(label);
    if (portal === undefined) {
      return pageInstead(request, 404, "There's no open portal at this address");
    }
    const origin = originOf(host);
    const cookie = cookieOf(origin, portal);
    if (portal.audience !== "everybody") {
      if (request.url.startsWith(DOOR) && request.url !== HOW_FAR) {
        const [given = "", search] = request.url.slice(DOOR.length).split("?");
        const wanted = URL.parse(new URLSearchParams(search).get("to") ?? "/", origin);
        const to = wanted?.origin === origin ? `${wanted.pathname}${wanted.search}` : "/";
        const secret = yield* portals.admit(portal, given);
        return secret === undefined
          ? pageInstead(
              request,
              403,
              "This link no longer works",
              portal.audience === "me" ? '<a href="/">Open the page</a>' : "",
            )
          : yield* Effect.orDie(HttpServerResponse.setCookie(leadTo(to), cookie.name, secret, cookie.options));
      }
      const shown = request.cookies[cookie.name];
      if (shown === undefined || !(yield* portals.knows(portal, shown))) {
        if (!isForPage(request)) {
          return pageInstead(request, 401, "");
        }
        const of = JsonText.of({ label, path: request.url });
        return portal.audience === "me"
          ? leadTo(UrlPath.make`${UrlPath.raw(home)}/tabs/${PLUGIN}/${ENTER}?of=${of}`)
          : pageInstead(request, 403, "You need this page's link to open it");
      }
    }
    const { target } = portal;
    if (target._tag === "Craft") {
      return yield* craftOf(request, target.craftId);
    }
    const { environmentId, port } = target;
    const { audience } = portal;
    // Any robot could keep one awake that everybody may wake.
    const mayWake = audience !== "everybody";
    const sought = Effect.map(environmentOf(environmentId, port), (environment) => ({ environment, port, audience }));
    const passed = pass({ environmentId, port, origin, cookie: cookie.name }).pipe(
      Effect.raceFirst(Effect.as(portals.over(portal), HttpServerResponse.empty({ status: 503 }))),
      // What asks in the background wakes nothing: a tab that is forgotten would do so for days.
      Effect.catchTag("EnvironmentUnavailable", (error) =>
        mayWake && isVisit(request)
          ? Effect.flatMap(sought, (one) =>
              one.environment.target._tag === "Made" ? waking.page(one) : Effect.fail(error),
            )
          : Effect.fail(error),
      ),
    );
    const isAsked = mayWake && request.url === HOW_FAR;
    return yield* (isAsked ? Effect.flatMap(sought, waking.howFar) : passed).pipe(
      Effect.catchTags({
        PortClosed: () => Effect.succeed(pageInstead(request, 502, `Nothing is running on port ${port}`)),
        PortLost: () => Effect.succeed(pageInstead(request, 502, "The connection to this page was lost")),
        EnvironmentUnavailable: (error) => Effect.succeed(pageInstead(request, 503, whyAway(error))),
      }),
    );
  });
});
