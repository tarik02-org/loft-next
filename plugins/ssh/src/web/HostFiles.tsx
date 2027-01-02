import type { FileEntry } from "@loft/domain/FilePlace";
import { useStart } from "@loft/plugin/client/start";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { useView, useViewRef, useViewSet } from "@loft/plugin/client/view";
import { useUpload } from "@loft/plugin/web/upload";
import { Anchor } from "@loft/ui/anchor";
import { useChooseFiles } from "@loft/ui/choosing";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { copyText } from "@loft/ui/copying";
import { DialogPresence } from "@loft/ui/dialogs";
import { download } from "@loft/ui/download";
import { FilesDrop } from "@loft/ui/FilesDrop";
import { FilesHead, FilesOutline } from "@loft/ui/FilesHead";
import { TabBody } from "@loft/ui/layout";
import { PlacesTree } from "@loft/ui/PlacesTree";
import type { Detail, FolderState } from "@loft/domain/fileTree";
import { UploadRow } from "@loft/ui/UploadRow";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Schema from "effect/Schema";
import {
  CopyIcon,
  DownloadIcon,
  FolderPlusIcon,
  PencilIcon,
  SquareTerminalIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useState } from "react";

import type { HostId } from "../Host.ts";
import { fileUrl, useFolders, useHome, useReadAgain } from "../client/files.ts";
import {
  filtered,
  folderOfRow,
  HOME,
  isFolderRow,
  isTop,
  joined,
  LABELS,
  pathOfRow,
  rowAbove,
} from "../client/paths.ts";
import { FILE_TAB, TERMINAL_TAB } from "../client/tabs.ts";
import { AskedOfFiles } from "./AskedOfFiles.tsx";
import type { Asking } from "./AskedOfFiles.tsx";
import { NotThere } from "./Instead.tsx";
import { uploads, useArrived, useUploads } from "./uploads.ts";

const UNFOLDED: ReadonlySet<string> = new Set([`${HOME}/`]);
const NO_MARKS: ReadonlyArray<never> = [];

interface HostFilesProps {
  readonly hostId: HostId;
  readonly shown: boolean;
  readonly onOpen: (address: TabAddress) => void;
}

/** The files of a host, as the app shows those of a project. */
export function HostFiles({ hostId, shown, onOpen }: HostFilesProps) {
  const { data: home, error, isFetching, refetch } = useHome(hostId, shown);
  return (
    <TabBody>
      {home !== undefined ? (
        <Files hostId={hostId} home={home} shown={shown} onOpen={onOpen} />
      ) : error !== null ? (
        <NotThere hostId={hostId} error={error} isBusy={isFetching} onAgain={() => void refetch()} />
      ) : (
        <FilesOutline />
      )}
    </TabBody>
  );
}

function Files({ hostId, home, shown, onOpen }: HostFilesProps & { readonly home: string }) {
  const [filter, setFilter] = useView("filter", Schema.String, "");
  const { names: unfolded, set: setUnfolded } = useViewSet("unfolded", UNFOLDED);
  const [selected, setSelected] = useView("selected", Schema.String, "");
  const kept = useViewRef("scroll", Anchor);
  const upload = useUpload();
  const start = useStart();
  const open = useMemo(() => [...unfolded].toSorted(), [unfolded]);
  const paths = useMemo(() => open.map((row) => pathOfRow(row, home)), [open, home]);
  const answers = useFolders(hostId, paths, shown);
  const readAgain = useReadAgain(hostId);
  const going = useUploads(hostId);
  const arrived = useArrived();
  const readNews = useEffectEvent(readAgain);
  useEffect(() => {
    if (arrived > 0) {
      readNews();
    }
  }, [arrived]);
  const folders = useMemo((): ReadonlyMap<string, FolderState> => {
    const all = new Set(open);
    return new Map(
      open.flatMap((row, index) => {
        const answer = answers[index];
        return answer === undefined
          ? []
          : [[row, { ...answer, folder: answer.folder && filtered(answer.folder, row, filter, all) }] as const];
      }),
    );
  }, [open, answers, filter]);
  const entryOf = useMemo(
    () =>
      (row: string): FileEntry | undefined => {
        const above = rowAbove(row);
        const name = row.slice(above.length).replace(/\/$/, "");
        return folders.get(above)?.folder?.entries.find((entry) => entry.name === name);
      },
    [folders],
  );
  const detailOf = useMemo(
    () =>
      (row: string): Detail | undefined => {
        if (row === `${HOME}/`) {
          return { text: home };
        }
        const entry = isFolderRow(row) ? undefined : entryOf(row);
        return entry && { text: FileSize.say(entry.size) };
      },
    [entryOf, home],
  );

  const [asking, setAsking] = useState<Asking>();
  const chosenFolder = pathOfRow(folderOfRow(selected), home);

  const send = (folder: string, files: ReadonlyArray<File>, replaces: boolean) => {
    for (const file of files) {
      uploads.send(start, upload, { hostId, path: joined(folder, file.name), file, replaces });
    }
  };
  const add = (folder: string, files: ReadonlyArray<File>) => {
    const there = answers[paths.indexOf(folder)]?.folder?.entries ?? [];
    const names = files.map(({ name }) => name).filter((name) => there.some((entry) => entry.name === name));
    if (names.length === 0) {
      send(folder, files, false);
    } else {
      setAsking({ _tag: "Replace", folder, files, names });
    }
  };
  const pick = useChooseFiles(add);

  /** Of the row that somebody has pointed at, which need not be the one that is chosen. */
  const entriesOf = (row: string): ReadonlyArray<MenuEntry> => {
    const path = pathOfRow(row === "" ? `${HOME}/` : row, home);
    const folder = pathOfRow(folderOfRow(row), home);
    const isFile = row !== "" && !isFolderRow(row);
    const isLasting = row === "" || isTop(row);
    return [
      isFile && {
        label: "Download",
        icon: DownloadIcon,
        onSelect: () => {
          download(fileUrl(hostId, path), PosixPath.name(path));
        },
      },
      {
        label: "Upload here…",
        icon: UploadIcon,
        onSelect: () => {
          pick(folder);
        },
      },
      {
        label: "New folder…",
        icon: FolderPlusIcon,
        onSelect: () => {
          setAsking({ _tag: "NewFolder", folder });
        },
      },
      {
        label: "Open a terminal here",
        icon: SquareTerminalIcon,
        onSelect: () => {
          onOpen(TERMINAL_TAB.at({ hostId, shell: crypto.randomUUID(), folder }));
        },
      },
      {
        label: "Copy path",
        icon: CopyIcon,
        onSelect: () => {
          copyText(path);
        },
      },
      !isLasting && "separator",
      !isLasting && {
        label: "Rename…",
        icon: PencilIcon,
        onSelect: () => {
          setAsking({ _tag: "Rename", path, isFolder: !isFile });
        },
      },
      !isLasting && {
        label: "Delete…",
        icon: Trash2Icon,
        destructive: true,
        onSelect: () => {
          setAsking({ _tag: "Delete", path, isFolder: !isFile });
        },
      },
    ];
  };
  return (
    <FilesDrop
      folderOf={folderOfRow}
      sayOf={(folder) => `Drop to put it in ${pathOfRow(folder, home)}`}
      onDrop={(folder, files) => {
        add(pathOfRow(folder, home), files);
      }}
      below={going.map(({ key, name, path, sent, stop }) => (
        <UploadRow key={key} name={name} path={path} sent={sent} onStop={stop} />
      ))}
    >
      {(dropAt) => (
        <>
          <FilesHead
            filter={filter}
            onFilter={setFilter}
            onRefresh={readAgain}
            onAddFolder={undefined}
            folder={chosenFolder}
            isUploading={false}
            onUpload={() => {
              pick(chosenFolder);
            }}
          />
          <PlacesTree
            labels={LABELS}
            folders={folders}
            marks={NO_MARKS}
            detailOf={detailOf}
            selected={selected === "" ? undefined : selected}
            dropAt={dropAt}
            kept={kept}
            entriesOf={entriesOf}
            onSelect={([row]) => {
              if (row !== undefined && row !== selected) {
                setSelected(row);
                if (!isFolderRow(row)) {
                  onOpen(FILE_TAB.at({ hostId, path: pathOfRow(row, home) }));
                }
              }
            }}
            onCarry={() => undefined}
            onFold={(row, isFolded) => {
              setUnfolded((before) =>
                isFolded ? new Set([...before].filter((one) => one !== row)) : new Set([...before, row]),
              );
            }}
          />
          <DialogPresence>
            {asking === undefined ? undefined : (
              <AskedOfFiles
                hostId={hostId}
                asking={asking}
                onReplace={(folder, files) => {
                  send(folder, files, true);
                }}
                onClose={() => {
                  setAsking(undefined);
                }}
              />
            )}
          </DialogPresence>
        </>
      )}
    </FilesDrop>
  );
}
