import * as UrlPath from "@loft/utils/UrlPath";

/** Of Loft itself, at GitHub. */
export const REPOSITORY = "tarik02-org/loft";

/**
 * What the files of a release are called: product, system and machine, in the words of `PROGRAMS` in the server.
 * GitHub lists them by name, so what people look for has to come before what Loft gets for itself.
 */
export const DESKTOP_MACOS = "loft-desktop-macos-arm64.zip";
/** `electron-builder.yml` calls it so. */
export const DESKTOP_WINDOWS = "loft-desktop-windows-x64-setup.exe";

/**
 * What a desktop app that updates itself reads first: of the package for its system what `bundle.json` says of the bundle.
 * A nightly has both, and their signatures.
 */
export const DESKTOP_MACOS_ABOUT = "loft-update-desktop-macos-arm64.json";
export const DESKTOP_WINDOWS_ABOUT = "loft-update-desktop-windows-x64.json";

/** The machine is in the words of `uname -m` here, as the command in `install.md` makes the name from that. */
export const SERVER_LINUX_X64 = "loft-server-linux-x86_64.tar.gz";
export const SERVER_LINUX_ARM64 = "loft-server-linux-aarch64.tar.gz";
export const SERVER_MACOS = "loft-server-macos-arm64.tar.gz";
export const SERVER_WINDOWS = "loft-server-windows-x64.zip";

export const BUNDLE_ABOUT = "bundle.json";
/** With the version, as `bundle.json` leads to it: while a prerelease is renewed, both files of that are there. */
export const updateFile = (version: string): string => `loft-update-${version}.zip`;
/**
 * What a Loft gets for itself once it reaches a computer or server of that system: by what the program is called in a
 * bundle, the file with it. Pi's daemon for Linux is in every bundle, as almost every sandbox and server needs one.
 */
export const SUPPORT: Readonly<Record<string, string>> = {
  "loft-cli-linux-x64": "loft-support-link-linux-x64.gz",
  "loft-cli-linux-arm64": "loft-support-link-linux-arm64.gz",
  "loft-cli-macos-x64": "loft-support-link-macos-x64.gz",
  "loft-cli-macos-arm64": "loft-support-link-macos-arm64.gz",
  "loft-cli-windows-x64.exe": "loft-support-link-windows-x64.gz",
  "loft-microsandbox-linux-x64": "loft-support-microsandbox-linux-x64.gz",
  "loft-microsandbox-linux-arm64": "loft-support-microsandbox-linux-arm64.gz",
  "loft-microsandbox-macos-arm64": "loft-support-microsandbox-macos-arm64.gz",
  "loft-microsandbox-windows-x64.exe": "loft-support-microsandbox-windows-x64.gz",
  "pi-env-android-x64": "loft-support-pi-env-android-x64.gz",
  "pi-env-android-arm64": "loft-support-pi-env-android-arm64.gz",
  "pi-env-darwin-x64": "loft-support-pi-env-macos-x64.gz",
  "pi-env-darwin-arm64": "loft-support-pi-env-macos-arm64.gz",
  "pi-env-windows-x64": "loft-support-pi-env-windows-x64.gz",
  "pi-env-windows-arm64": "loft-support-pi-env-windows-arm64.gz",
};
/**
 * The tag of the one prerelease with the Edge builds. Its title is the version of the newest, and changes once all files
 * of that are there. So the files of several builds are beside each other, and no two of them may have the same name.
 */
export const EDGE = "edge";
/** `bundle.json` of an Edge build. */
export const edgeBundle = (version: string): string => `bundle-${version}.json`;
/** By what is in it: builds with the same program have one file, which stays as long as one of them does. */
export const edgeSupport = (file: string, sha256: string): string =>
  file.replace(/\.gz$/, `-${sha256.slice(0, 16)}.gz`);
export const DOCS = "loft-docs.tar.gz";
export const SUMS = "SHA256SUMS";

const DOWNLOADS: ReadonlyArray<readonly [string, string]> = [
  ["The desktop app for a Mac with Apple silicon", DESKTOP_MACOS],
  ["The desktop app for Windows on x64", DESKTOP_WINDOWS],
  ["A server on Linux with x64", SERVER_LINUX_X64],
  ["A server on Linux with arm64", SERVER_LINUX_ARM64],
  ["A server on a Mac with Apple silicon", SERVER_MACOS],
  ["A server on Windows with x64", SERVER_WINDOWS],
];

const BEGIN = "<!-- downloads -->";
const END = "<!-- /downloads -->";

/** Which file is for whom, of the release with that tag. `page` is that of the repository. */
export const downloadsTable = (page: string, tag: string): string => {
  const addressOf = (file: string) => UrlPath.make`${UrlPath.raw(page)}/releases/download/${tag}/${file}`;

  return [
    "| What you want | File |",
    "| --- | --- |",
    ...DOWNLOADS.map(([what, file]) => `| ${what} | [${file}](${addressOf(file)}) |`),
  ].join("\n");
};

/** What the notes of a release begin with. */
export const downloadsOf = (page: string, tag: string, { isSigned }: { readonly isSigned: boolean }): string => {
  const install = UrlPath.make`${UrlPath.raw(page)}/blob/master/docs/server/install.md`;
  // The instructions are for what is published from master, and want a signature.
  const how = `[How to install it](${install}), and [how to check the download](${install}#check-the-download) with \`${SUMS}\`.`;

  return [BEGIN, downloadsTable(page, tag), ...(isSigned ? [how] : []), END].join("\n\n");
};

const changeLine = (commit: string, title: string) => `- ${commit} ${title}`;

/** What is said of the Edge builds, with the newest changes first. */
export const edgeNotes = (
  page: string,
  changes: ReadonlyArray<{ readonly commit: string; readonly title: string }>,
): string => {
  const docs = UrlPath.make`${UrlPath.raw(page)}/blob/master/docs/server/updates.md`;
  return [
    BEGIN,
    `Each change to Loft, minutes after it's merged. There is nothing to download here: install a nightly, and choose [the channel **Edge**](${docs}#edge) in its settings.`,
    END,
    changes.map(({ commit, title }) => changeLine(commit, title)).join("\n"),
  ].join("\n\n");
};

/** Of these notes, what has changed since that commit. All of it if they don't go back so far. */
export const changesSince = (notes: string, commit: string): string => {
  const lines = notes.split("\n");
  const end = lines.findIndex((line) => line.startsWith(changeLine(commit.slice(0, 7), "").trimEnd()));
  return end === -1 ? notes : lines.slice(0, end).join("\n");
};

/** The notes for somebody whose Loft gets the files itself. */
export const withoutDownloads = (notes: string): string => {
  const end = notes.startsWith(BEGIN) ? notes.indexOf(END) : -1;
  return end === -1 ? notes : notes.slice(end + END.length).trimStart();
};
