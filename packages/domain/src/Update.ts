import * as UrlPath from "@loft/utils/UrlPath";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

import { SharedCredentialRef } from "./CredentialRef.ts";

/** What becomes of a newer version of Loft: nobody looks for one, a person is told, or it is taken at once. */
export const UpdateMode = Schema.Literals(["off", "tell", "itself"]);
export type UpdateMode = typeof UpdateMode.Type;
export const USUAL_MODE: UpdateMode = "tell";

export const RestartMode = Schema.Literals(["soft", "hard"]);
export type RestartMode = typeof RestartMode.Type;

export const UpdateSource = Schema.Union([
  Schema.TaggedStruct("Stable", {}),
  Schema.TaggedStruct("Nightly", {}),
  Schema.TaggedStruct("Edge", {}),
  /** A folder with `bundle.json` and the file that this names, as a release of Loft has them. */
  Schema.TaggedStruct("Address", {
    url: Schema.String.check(Schema.isPattern(/^https?:\/\/[^\s/]+/, { message: "Not an address with https://" })),
  }),
]);
export type UpdateSource = typeof UpdateSource.Type;

export const isNightly = (version: string): boolean => version.includes("-nightly.");
export const isEdge = (version: string): boolean => version.includes("-edge.");
/** Both are made of `master` as it is, without a release. */
export const isFromMaster = (version: string): boolean => isNightly(version) || isEdge(version);
export const isNightlyTag = (tag: string): boolean => /^v\d+\.\d+\.\d+-nightly\.\d{8}\.[\da-f]{7}$/.test(tag);

export const GitHubRelease = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
  security: Schema.optionalKey(Schema.Boolean),
  published_at: Schema.NullOr(Schema.String),
});

/** Several nightlies can have the same date, and their commits are in no order. */
export const publishedNightlies = <A extends typeof GitHubRelease.Type>(releases: ReadonlyArray<A>) =>
  releases
    .filter(
      (one): one is A & { readonly published_at: string } =>
        !one.draft && one.prerelease && one.published_at !== null && isNightlyTag(one.tag_name),
    )
    .toSorted((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));

/** Whoever runs a nightly or an Edge build gets more of these where nobody says it. */
export const usualSource = (version: string): UpdateSource => ({
  _tag: isEdge(version) ? "Edge" : isNightly(version) ? "Nightly" : "Stable",
});

/** What a build of Loft was made of. */
export const BuildSource = Schema.Struct({
  /** None where no branch was checked out, as in CI. */
  branch: Schema.NullOr(Schema.String),
  /** Short, and with `-dirty` where files differed from it. */
  commit: Schema.String,
});
export type BuildSource = typeof BuildSource.Type;
/** What a build of the app alone says of itself, in the file `APP_ABOUT` beside its page. */
export const AppAbout = Schema.fromJsonString(BuildSource);
export const APP_ABOUT = "about.json";
/** Where the server itself leads back to its own app, also where the other one shows nothing. */
export const BACK_PATH = "/back";
/** What the server says with the page, by its name, where that is of a build that an agent has made. */
export const APP_BUILD = "loft-app-build";
/** For people: `own-build · c0ffee1`. */
export const describeSource = ({ branch, commit }: BuildSource): string =>
  [...(branch === null ? [] : [branch]), commit.replace(/-dirty$/, " with uncommitted changes")].join(" · ");

/** Builds of Loft that agents have made have a name behind the version that they are made of. */
export const isOwnBuild = (version: string): boolean => version.includes("+");

export const ReleaseInfo = Schema.Struct({
  publishedAt: Schema.optionalKey(Schema.String),
  security: Schema.optionalKey(Schema.Boolean),
});
export type ReleaseInfo = typeof ReleaseInfo.Type;

/** What is said of a file that Loft or the desktop app updates itself to, beside it in the release. That is signed. */
export const Released = Schema.Struct({
  version: Schema.String,
  built: Schema.DateTimeUtcFromString,
  file: Schema.String.check(Schema.makeFilter(UrlPath.canHold)),
  sha256: Schema.String,
});

export const releaseInfo = (publishedAt?: string | null, security?: boolean): ReleaseInfo | undefined =>
  (publishedAt === undefined || publishedAt === null) && security === undefined
    ? undefined
    : {
        ...(publishedAt === undefined || publishedAt === null ? {} : { publishedAt }),
        ...(security === undefined ? {} : { security }),
      };

export const DEFAULT_RELEASE_AGE_DAYS = 3;
const Days = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Exception = Schema.Union([Schema.Literals(["manual", "immediate"]), Days]);

export const UpdateSettings = Schema.Struct({
  minimumReleaseAgeDays: Schema.optionalKey(Days),
  /** Keyed by UpdatableId, so a plugin and a skill with the same name are distinct. */
  exceptions: Schema.optionalKey(Schema.Record(Schema.String, Exception)),
  mode: Schema.optionalKey(UpdateMode),
  /** The same for other things than Loft, by their kinds: `Updatable.ts`. */
  kinds: Schema.optionalKey(Schema.Record(Schema.String, UpdateMode)),
  /** `usualSource` of the published version where nobody says it. */
  from: Schema.optionalKey(UpdateSource),
  /** Whose token is shown where releases are private. */
  credential: Schema.optionalKey(SharedCredentialRef),
});
export type UpdateSettings = typeof UpdateSettings.Type;

/** Earliest automatic install in epoch milliseconds, zero for no wait, null for manual only. */
export function autoUpdateAt(
  settings: UpdateSettings | undefined,
  id: string,
  release: ReleaseInfo | undefined,
): number | null {
  const exception = settings?.exceptions?.[id];
  if (exception === "manual") {
    return null;
  }
  if (exception === "immediate" || release?.security === true || release?.publishedAt === undefined) {
    return 0;
  }
  const days = exception ?? settings?.minimumReleaseAgeDays ?? DEFAULT_RELEASE_AGE_DAYS;
  const published = Date.parse(release.publishedAt);
  return days === 0 || !Number.isFinite(published) ? 0 : published + Duration.toMillis(Duration.days(days));
}
