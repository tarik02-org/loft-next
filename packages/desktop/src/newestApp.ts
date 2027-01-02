import { DESKTOP_MACOS_ABOUT, DESKTOP_WINDOWS_ABOUT, REPOSITORY } from "@loft/domain/ReleaseFiles";
import { NAMESPACES } from "@loft/domain/Signed";
import { GitHubRelease, isNightlyTag, publishedNightlies, Released } from "@loft/domain/Update";
import * as SshSignature from "@loft/utils/SshSignature";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const RELEASES = UrlPath.make`https://api.github.com/repos/${UrlPath.segments(REPOSITORY)}/releases`;

/** Why there is no newer version of the app, for the person. */
export class NoUpdate extends Schema.TaggedError<NoUpdate>()("NoUpdate", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}
const noUpdate = (detail: string) => new NoUpdate({ detail });

const Release = Schema.Struct({
  ...GitHubRelease.fields,
  assets: Schema.Array(Schema.Struct({ name: Schema.String, browser_download_url: Schema.String })),
});
const decodeReleased = Schema.decodeEffect(Schema.fromJsonString(Released));

export type Channel = "Stable" | "Nightly";

/** Nothing for what nobody publishes, such as a build of a checkout or the preview of a pull request. */
export const channelOf = (version: string): Channel | undefined =>
  isNightlyTag(`v${version}`)
    ? "Nightly"
    : /^\d+\.\d+\.\d+$/.test(version) && version !== "0.0.0"
      ? "Stable"
      : undefined;

export type NewestApp = Omit<typeof Released.Type, "file"> & { readonly request: HttpClientRequest.HttpClientRequest };

/** The newest app of a channel for this system. One of `keys` has to have signed what is said of it. */
export const newestApp = Effect.fn("newestApp")(function* (
  channel: Channel,
  isMac: boolean,
  keys: ReadonlyArray<string>,
): Effect.fn.Return<
  NewestApp,
  NoUpdate,
  HttpClient.HttpClient | Effect.Services<ReturnType<typeof SshSignature.signer>>
> {
  const http = yield* HttpClient.HttpClient;
  const ask = Effect.fnUntraced(function* (address: string) {
    const { host } = new URL(address);
    return yield* http.get(address).pipe(
      Effect.catchTag("HttpClientError", () => noUpdate(`${host} can't be reached`)),
      Effect.flatMap(
        HttpClientResponse.matchStatus({
          200: (answer) => Effect.succeed(answer),
          404: () => noUpdate("There is no release yet"),
          orElse: ({ status }) => noUpdate(`${host} answered ${status}`),
        }),
      ),
    );
  });
  const strange = () => noUpdate("GitHub gave an unexpected answer");

  const release =
    channel === "Stable"
      ? yield* Effect.flatMap(ask(`${RELEASES}/latest`), HttpClientResponse.schemaBodyJson(Release)).pipe(
          Effect.catchTag(["SchemaError", "HttpClientError"], strange),
        )
      : yield* Effect.flatMap(
          ask(`${RELEASES}?per_page=100`),
          HttpClientResponse.schemaBodyJson(Schema.Array(Release)),
        ).pipe(
          Effect.map((all) => publishedNightlies(all)[0]),
          Effect.catchTag(["SchemaError", "HttpClientError"], strange),
        );
  const addressOf = (name: string) => release?.assets.find((one) => one.name === name)?.browser_download_url;

  const about = isMac ? DESKTOP_MACOS_ABOUT : DESKTOP_WINDOWS_ABOUT;
  const [aboutAt, signatureAt] = [addressOf(about), addressOf(`${about}.sig`)];
  if (aboutAt === undefined || signatureAt === undefined) {
    return yield* noUpdate("The newest release has no app for this computer");
  }
  const said = new Uint8Array(
    yield* Effect.flatMap(ask(aboutAt), ({ arrayBuffer }) => arrayBuffer).pipe(
      Effect.catchTag("HttpClientError", strange),
    ),
  );
  const signature = yield* Effect.flatMap(ask(signatureAt), ({ text }) => text).pipe(
    Effect.catchTag("HttpClientError", strange),
  );
  const by = yield* SshSignature.signer(said, signature, NAMESPACES.desktop);
  if (by === undefined || !keys.includes(by)) {
    return yield* noUpdate("The newest version isn't signed by Loft, so it wasn't installed");
  }

  const { file, ...released } = yield* Effect.catchTag(
    decodeReleased(new TextDecoder().decode(said)),
    "SchemaError",
    strange,
  );
  const fileAt = addressOf(file);
  return fileAt === undefined
    ? yield* noUpdate("The newest release has no app for this computer")
    : { ...released, request: HttpClientRequest.get(fileAt) };
});
