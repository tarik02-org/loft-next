import { LOFT_KEYS } from "@loft/domain/Signed";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Binaries from "./Binaries.ts";
import * as Dependencies from "./Dependencies.ts";
import * as Desktop from "./Desktop.ts";
import * as Edge from "./Edge.ts";
import * as GitHub from "./GitHub.ts";
import * as Nightly from "./Nightly.ts";
import * as Preview from "./Preview.ts";
import * as PullRequestTitle from "./PullRequestTitle.ts";
import * as Registry from "./Registry.ts";
import * as Release from "./Release.ts";
import * as Server from "./Server.ts";
import * as Signing from "./Signing.ts";

const RELEASE_FILES = "release";
const SIGNED_FILES = "signed";
/** With a file for each image that was pushed, called by its digest. */
const IMAGES = "image";

/** For the commands that look at images. Built when one runs, so the others and `--help` need no token. */
const images = Layer.mergeAll(GitHub.layer, Registry.layer);

const dryRunFlag = Flag.Boolean("dry-run").pipe(
  Flag.withDescription("List what would be deleted, the manifests of each index included, and delete nothing"),
  Flag.withDefault(false),
);

const pullRequestFlag = Flag.Int("pr").pipe(Flag.withDescription("The pull request's number"));

const publishPreview = Command.make(
  "publish-preview",
  {
    pull: pullRequestFlag,
    version: Flag.String("version"),
    commit: Flag.String("commit").pipe(Flag.withDescription("What it was built from")),
    base: Flag.String("base").pipe(Flag.withDescription("A commit of the default branch, for the tag")),
  },
  ({ base, ...tried }) => Preview.publish(tried, base, RELEASE_FILES, IMAGES),
).pipe(
  Command.withDescription("Put a preview of a pull request into an image and a prerelease, and say so in a comment"),
  Command.provide(GitHub.layer),
);

const deletePreview = Command.make("delete-preview", { pull: pullRequestFlag }, ({ pull }) =>
  Preview.remove(pull),
).pipe(
  Command.withDescription("Delete the images, the prerelease and the comment of the preview of a pull request"),
  Command.provide(images),
);

const pruneNightlies = Command.make(
  "prune-nightlies",
  {
    keep: Flag.Int("keep").pipe(Flag.withDescription("How many of the newest nightlies to keep"), Flag.withDefault(12)),
    dryRun: dryRunFlag,
  },
  ({ keep, dryRun }) => Nightly.prune(keep, dryRun),
).pipe(Command.withDescription("Delete older nightly releases, tags and images"), Command.provide(images));

const checkPrTitle = Command.make("check-pr-title", { title: Argument.String("title") }, ({ title }) =>
  PullRequestTitle.check(title),
).pipe(Command.withDescription("Check the title of a pull request"));

const releaseTitle = Command.make("release-title", {}, () => Release.title).pipe(
  Command.withDescription("Name the pull request of the next release"),
);

const RELEASED = { loft: Release.LOFT, "claude-agent": Release.CLAUDE_AGENT };
const whatArgument = Argument.Literals("what", ["loft", "claude-agent"]).pipe(
  Argument.withDescription("What has the release"),
);

const followContract = Command.make("follow-contract", {}, () => Release.followContract).pipe(
  Command.withDescription("Have Claude Agent released too, if the contract of plugins has another number now"),
);

const followLink = Command.make("follow-link", {}, () => Release.followLink).pipe(
  Command.withDescription("Have Loft released too, if Loft Link gets a version"),
);

const writeLinkVersion = Command.make("write-link-version", {}, () => Release.writeLinkVersion).pipe(
  Command.withDescription("Write the version of crates/cli/package.json to where Cargo has it"),
);

const tagRelease = Command.make("tag-release", { what: whatArgument }, ({ what }) => Release.tag(RELEASED[what])).pipe(
  Command.withDescription("Tag the version that is checked out, unless it is tagged"),
  Command.provide(GitHub.layer),
);

const archiveBundle = Command.make("archive-bundle", {}, () =>
  Binaries.archiveBundle("packages/server/dist", RELEASE_FILES),
).pipe(Command.withDescription("Put the bundle beside what a Loft that updates itself reads of it"));

const archiveBinaries = Command.make("archive-binaries", {}, () =>
  Binaries.archiveBinaries("packages/server/dist", RELEASE_FILES),
).pipe(Command.withDescription("Put the binaries into archives for the release"));

const takeWindowsBinary = Command.make(
  "take-windows-binary",
  { archives: Argument.String("archives") },
  ({ archives }) => Binaries.takeWindowsBinary(archives, "packages/server/dist"),
).pipe(Command.withDescription("Take the binary for Windows out of its archive, for the desktop app"));

const archiveDocs = Command.make("archive-docs", {}, () =>
  Binaries.archiveDocs("packages/server/dist", RELEASE_FILES),
).pipe(Command.withDescription("Put the documentation of the bundle into an archive for the release"));

const packageDesktop = Command.make(
  "package-desktop",
  { platform: Argument.Literals("platform", Desktop.PLATFORMS), version: Argument.String("version") },
  ({ platform, version }) => Desktop.make(platform, version, RELEASE_FILES),
).pipe(Command.withDescription("Make the package of the desktop app: for Macs on Linux, for Windows on Windows"));

const tryInstaller = Command.make("try-installer", {}, () => Desktop.tryInstaller(RELEASE_FILES)).pipe(
  Command.withDescription("Install the package of the desktop app on Windows, and try the server in it"),
);

const signDesktop = Command.make("sign-desktop", {}, () => Desktop.signMac(RELEASE_FILES)).pipe(
  Command.withDescription("Sign the desktop app for Macs with the certificate of Loft, if there is one"),
);

const signRelease = Command.make("sign-release", {}, () => Signing.sign(RELEASE_FILES, SIGNED_FILES, LOFT_KEYS)).pipe(
  Command.withDescription(
    "Sign the files of a release, and put what is new or changed by that into a folder of its own",
  ),
);

const signPrograms = Command.make(
  "sign-programs",
  { folder: Argument.String("folder"), out: Argument.String("out") },
  ({ folder, out }) => Signing.signPrograms(folder, out, LOFT_KEYS),
).pipe(Command.withDescription("Sign the programs for computers, and put the signatures into a folder of their own"));

const publishRelease = Command.make(
  "publish-release",
  { what: whatArgument, version: Argument.String("version") },
  ({ what, version }) => Release.publish(RELEASED[what], version, RELEASE_FILES),
).pipe(
  Command.withDescription("Make the GitHub release of a version that is tagged, with the files for it"),
  Command.provide(GitHub.layer),
);

const nightlyVersion = Command.make(
  "nightly-version",
  { edge: Flag.String("edge").pipe(Flag.withDescription("The commit, for an Edge build of it"), Flag.optional) },
  ({ edge }) => Nightly.versions(Option.getOrUndefined(edge)),
).pipe(
  Command.withDescription("Name the versions of Loft, Claude Agent and Loft Link in the nightly that is checked out"),
  Command.provide(GitHub.layer),
);

const planNightly = Command.make("plan-nightly", {}, () => Nightly.plan).pipe(
  Command.withDescription("Say whether master has commits since the last nightly and whether checks need to run"),
  Command.provide(GitHub.layer),
);

const publishNightly = Command.make("publish-nightly", { version: Argument.String("version") }, ({ version }) =>
  Nightly.publish(version, RELEASE_FILES, IMAGES),
).pipe(
  Command.withDescription("Publish a nightly with its image and changes since the last one"),
  Command.provide(GitHub.layer),
);

const planEdge = Command.make("plan-edge", {}, () => Edge.plan(".")).pipe(
  Command.withDescription(
    "Say which commit of master the next Edge build is of: the newest that has passed the checks",
  ),
  Command.provide(GitHub.layer),
);

const publishEdge = Command.make(
  "publish-edge",
  {
    version: Argument.String("version"),
    keep: Flag.Int("keep").pipe(
      Flag.withDescription("How many of the newest builds and programs to keep"),
      Flag.withDefault(12),
    ),
  },
  ({ version, keep }) => Edge.publish(version, RELEASE_FILES, keep),
).pipe(
  Command.withDescription("Put an Edge build beside the older ones, have Loft find it, and delete the oldest"),
  Command.provide(GitHub.layer),
);

const refreshDependencies = Command.make(
  "refresh-dependencies",
  { files: Argument.String("file").pipe(Argument.variadic()) },
  ({ files }) => Dependencies.refresh(files),
).pipe(
  Command.withDescription("Refresh checksums, the runtime manifest and notices for changed dependencies"),
  Command.provide(GitHub.layer),
);

const tryServer = Command.make(
  "try-server",
  {
    program: Argument.String("program"),
    args: Argument.String("args").pipe(Argument.variadic()),
  },
  ({ program, args }) => Server.tryOut(program, args),
).pipe(Command.withDescription("Start a server of Loft, look whether it is well and has its page, and stop it"));

/**
 * What the workflows run, on the repository of `GITHUB_REPOSITORY` and with `GH_TOKEN`. To delete images it needs
 * `packages: write` and the Admin role on the package, `read:packages` for `--dry-run`, and `contents: write` to release.
 */
export const command = Command.make("ci").pipe(
  Command.withDescription("Try and release Loft, and delete versions of its container image on ghcr.io"),
  Command.withSubcommands([
    tryServer,
    refreshDependencies,
    checkPrTitle,
    releaseTitle,
    followContract,
    followLink,
    writeLinkVersion,
    tagRelease,
    archiveBundle,
    archiveBinaries,
    takeWindowsBinary,
    archiveDocs,
    packageDesktop,
    tryInstaller,
    signDesktop,
    signRelease,
    signPrograms,
    publishRelease,
    nightlyVersion,
    planNightly,
    publishNightly,
    planEdge,
    publishEdge,
    publishPreview,
    deletePreview,
    pruneNightlies,
  ]),
);
