import { plainPage } from "@loft/plugin/server/plainPage";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

/** Of all that is said here itself. */
export const HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
};
/** Whether a person goes to the page, and no page that is open fetches it. Older browsers don't say. */
export const isVisit = (request: HttpServerRequest.HttpServerRequest): boolean =>
  isForPage(request) && (request.headers["sec-fetch-mode"] ?? "navigate") === "navigate";

/** Beside a 503, for scripts that ask again by themselves. In seconds. */
export const RETRY_AFTER = { "retry-after": "5" };
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";

/** Whether somebody looks at the answer, and not a script. */
export const isForPage = ({ method, headers }: HttpServerRequest.HttpServerRequest): boolean =>
  method === "GET" && headers["upgrade"] === undefined && headers["accept"]?.includes("text/html") === true;

/** A sentence in place of the page. Whoever does not look at it gets the status alone. */
export const pageInstead = (request: HttpServerRequest.HttpServerRequest, status: number, says: string, more = "") => {
  const headers = status === 503 ? { ...HEADERS, ...RETRY_AFTER } : HEADERS;
  return isForPage(request)
    ? HttpServerResponse.text(plainPage({ title: says, body: more, hasMark: false }), {
        status,
        contentType: "text/html; charset=utf-8",
        headers: { ...headers, "content-security-policy": POLICY },
      })
    : HttpServerResponse.empty({ status, headers });
};

export const leadTo = (url: string) => HttpServerResponse.redirect(url, { status: 302, headers: HEADERS });
