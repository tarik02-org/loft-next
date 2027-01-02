import { useState } from "react";
import type { DragEvent, ReactNode } from "react";

import { rowUnder } from "#/files/rowUnder.ts";

interface FilesDropProps {
  /** The folder that a row is, or is in; also of the room below all rows, which is an empty text. */
  readonly folderOf: (row: string) => string;
  /** Said while files are over a folder. */
  readonly sayOf: (folder: string) => string;
  readonly onDrop: (folder: string, files: ReadonlyArray<File>) => void;
  /** Gets the folder that files are over. */
  readonly children: (dropAt: string | undefined) => ReactNode;
  /** Below what is said of the folder, such as the files that are on their way. */
  readonly below?: ReactNode;
}

/** Around a tree of files: takes those that are dropped onto its folders. */
export function FilesDrop({ folderOf, sayOf, onDrop, children, below }: FilesDropProps) {
  const [dropAt, setDropAt] = useState<string>();
  const folderUnder = (event: DragEvent) => folderOf(rowUnder(event.nativeEvent) ?? "");
  return (
    <div
      role="presentation"
      className="flex min-h-0 flex-1 flex-col"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDropAt(folderUnder(event));
        }
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          setDropAt(undefined);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDropAt(undefined);
        onDrop(folderUnder(event), [...event.dataTransfer.files]);
      }}
    >
      {children(dropAt)}
      {dropAt !== undefined && (
        <p className="shrink-0 truncate border-t px-3 py-1.5 text-xs text-muted-foreground">{sayOf(dropAt)}</p>
      )}
      {below}
    </div>
  );
}
