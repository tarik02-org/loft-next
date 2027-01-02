import type { Environment } from "@loft/domain/Environment";
import { Environments } from "@loft/plugin/server/Environments";
import { Hosts } from "@loft/plugin/server/Hosts";
import { plainPage } from "@loft/plugin/server/plainPage";
import * as JsonText from "@loft/utils/JsonText";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Digest from "effect/crypto/Digest";
import * as Base64 from "effect/encoding/Base64";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import type { Audience } from "../Portal.ts";
import { HEADERS, RETRY_AFTER } from "./pages.ts";
import { DOOR } from "./Portals.ts";

/** What the page asks how far its sandbox is. No secret of a door is as short. */
export const HOW_FAR = `${DOOR}awake`;

/** How long the page is held back for what is known at once, such as that the sandbox is archived. */
const AT_ONCE = "300 millis";
/** How long an answer waits for news: shorter than a proxy does. */
const NEWS_TAKES = "20 seconds";
/** How long a server that went on with its sandbox may need to take a connection. */
const PORT_TAKES = "10 seconds";
const LOOKS = "250 millis";

interface Said {
  readonly says: string;
  readonly why: string;
}
/** What becomes of the page that somebody came for. The script below reads it. */
type Standing =
  | { readonly _tag: "Opens" }
  | ({ readonly _tag: "Waits"; readonly again: number } & Said)
  | ({ readonly _tag: "Stops"; readonly link?: { readonly says: string; readonly to: string } } & Said);

const OPENS: Standing = { _tag: "Opens" };
const WAKING: Standing = {
  _tag: "Waits",
  again: 0,
  says: "Waking the sandbox behind this page",
  why: "The page opens automatically.",
};
const FULL: Standing = {
  _tag: "Waits",
  again: 3000,
  says: "Waiting for a free place",
  why: "As many sandboxes are awake as can be. The page opens automatically once another one goes to sleep.",
};
const ARCHIVED: Standing = {
  _tag: "Stops",
  says: "The sandbox behind this page was archived",
  why: "Its server has to be started again.",
};
const failed = (why: string): Standing => ({
  _tag: "Stops",
  says: "The sandbox behind this page can't be reached right now",
  why,
  link: { says: "Try again", to: "" },
});
const sentenceOf = (detail: string) => `${detail.charAt(0).toUpperCase()}${detail.slice(1).replace(/\.$/, "")}.`;

const STYLE = `<style>
  [hidden] { display: none !important }
  #sign { display: flex; gap: .375rem }
  #sign i { width: .375rem; height: .375rem; border-radius: 50%; background: var(--primary); animation: breathe 1.8s ease-in-out infinite }
  #sign i:nth-child(2) { animation-delay: .3s }
  #sign i:nth-child(3) { animation-delay: .6s }
  @keyframes breathe { 0%, 60%, 100% { opacity: .25 } 30% { opacity: 1 } }
  @media (prefers-reduced-motion: reduce) { #sign i { animation: none; opacity: .5 } }
</style>`;
const SCRIPT = `
  const part = (id) => document.getElementById(id);
  const title = document.querySelector("h1");
  const draw = (now) => {
    document.title = title.textContent = now.says;
    // Said again, it would be read out again.
    if (part("why").textContent !== now.why) part("why").textContent = now.why;
    part("sign").hidden = now._tag !== "Waits";
    part("link").hidden = now.link === undefined;
    if (now.link) {
      part("link").textContent = now.link.says;
      part("link").setAttribute("href", now.link.to);
    }
    if (now._tag === "Waits") setTimeout(ask, now.again);
  };
  const ask = async () => {
    const answer = await fetch("${HOW_FAR}").catch(() => undefined);
    const now = answer?.ok ? await answer.json().catch(() => undefined) : undefined;
    // Closed meanwhile, or no longer let in: the page itself says so.
    if (now?._tag === "Opens" || (answer?.status >= 400 && answer.status < 500)) location.reload();
    else if (now) draw(now);
    // Loft itself is away, or the phone slept.
    else setTimeout(ask, 3000);
  };
  draw(JSON.parse(part("now").textContent));
`;
/** Without scripts it says what was so before. */
const pageOf = (now: Standing) =>
  plainPage({
    title: "The sandbox behind this page is asleep",
    head: STYLE,
    body: [
      '<p id="why" role="status"></p>',
      '<div id="sign" aria-hidden="true" hidden><i></i><i></i><i></i></div>',
      '<a id="link" href="" hidden></a>',
      `<script id="now" type="application/json">${JsonText.of(now).replaceAll("<", String.raw`\u003c`)}</script>`,
      `<script>${SCRIPT}</script>`,
    ].join(""),
    hasMark: false,
  });

interface Sought {
  readonly environment: Environment;
  readonly port: number;
  readonly audience: Audience;
}

/** Wakes a sandbox for who came for a page in it, and shows how far it is until the page can be there. */
export const makeWaking = Effect.fn("makeWaking")(function* () {
  const environments = yield* Environments;
  const { home } = yield* Hosts;
  const digest = yield* Digest.Digest;
  const hash = Base64.encode(yield* Effect.orDie(digest.digest(Digest.sha256, new TextEncoder().encode(SCRIPT))));
  const headers = {
    ...HEADERS,
    ...RETRY_AFTER,
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; connect-src 'self'; frame-ancestors 'none'`,
  };

  /** Returns too if nothing listens there after a while, which the page itself then says. */
  const untilListening = (environment: Environment, port: number) =>
    Effect.scoped(environments.connect(environment, port)).pipe(
      Effect.retry({ while: ({ _tag }) => _tag === "PortClosed", schedule: Schedule.spaced(LOOKS) }),
      Effect.timeoutOption(PORT_TAKES),
      Effect.catchTag("PortClosed", () => Effect.void),
    );

  const standing = ({ environment, port, audience }: Sought) =>
    Effect.gen(function* () {
      const woken = yield* environments.wake(environment);
      switch (woken._tag) {
        case "Awake":
          yield* untilListening(environment, port);
          return OPENS;
        case "Full":
          return FULL;
        case "Archived": {
          const to = UrlPath.make`${UrlPath.raw(home)}/sandboxes?row=${environment.id}`;
          return audience === "me" ? { ...ARCHIVED, link: { says: "Open it in Loft", to } } : ARCHIVED;
        }
      }
    }).pipe(
      // Others are not told what the person's servers are called.
      Effect.catchTag("EnvironmentUnavailable", ({ detail }) =>
        Effect.succeed(failed(audience === "me" ? sentenceOf(detail) : "It didn't wake up.")),
      ),
    );

  /** For who loads the page: that wakes it. */
  const page = Effect.fn("Waking.page")(function* (sought: Sought) {
    const now = Option.getOrElse(yield* Effect.timeoutOption(standing(sought), AT_ONCE), () => WAKING);
    return HttpServerResponse.text(pageOf(now._tag === "Opens" ? WAKING : now), {
      status: 503,
      contentType: "text/html; charset=utf-8",
      headers,
    });
  });

  /** For the page that is shown meanwhile. */
  const howFar = Effect.fn("Waking.howFar")(function* (sought: Sought) {
    const now = Option.getOrElse(yield* Effect.timeoutOption(standing(sought), NEWS_TAKES), () => WAKING);
    return HttpServerResponse.jsonUnsafe(now, { headers: HEADERS });
  });

  return { page, howFar };
});
