import { ConfirmDialog, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";

import type { HostId } from "../Host.ts";
import { useMakeFolder, useRemoveFile, useRename } from "../client/files.ts";
import { besides, joined } from "../client/paths.ts";

/** What a name of a file cannot have. */
const NAME = { pattern: "[^\\/]+", title: "A name, without slashes" };

/** What somebody is asked before it is done. */
export type Asking =
  | { readonly _tag: "Rename" | "Delete"; readonly path: string; readonly isFolder: boolean }
  | { readonly _tag: "NewFolder"; readonly folder: string }
  | {
      readonly _tag: "Replace";
      readonly folder: string;
      readonly files: ReadonlyArray<File>;
      readonly names: ReadonlyArray<string>;
    };

interface AskedOfFilesProps {
  readonly hostId: HostId;
  readonly asking: Asking;
  readonly onReplace: (folder: string, files: ReadonlyArray<File>) => void;
  readonly onClose: () => void;
}

export function AskedOfFiles({ hostId, asking, onReplace, onClose }: AskedOfFilesProps) {
  const rename = useRename(hostId);
  const remove = useRemoveFile(hostId);
  const makeFolder = useMakeFolder(hostId);
  switch (asking._tag) {
    case "Rename":
      return (
        <FormDialog
          title={`Rename ${PosixPath.name(asking.path)}`}
          action="Rename"
          onClose={onClose}
          onSubmit={(form) => rename.run({ path: asking.path, to: besides(asking.path, text(form, "name")) })}
        >
          <Field label="Name" name="name" required {...NAME} defaultValue={PosixPath.name(asking.path)} />
        </FormDialog>
      );
    case "NewFolder":
      return (
        <FormDialog
          title={`New folder in ${asking.folder}`}
          action="Make"
          onClose={onClose}
          onSubmit={(form) => makeFolder.run(joined(asking.folder, text(form, "name")))}
        >
          <Field label="Name" name="name" required {...NAME} />
        </FormDialog>
      );
    case "Delete":
      return (
        <ConfirmDialog
          title={`Delete ${PosixPath.name(asking.path)}?`}
          description={
            asking.isFolder
              ? `${asking.path} and everything in it will be deleted from the host. This can't be undone.`
              : `${asking.path} will be deleted from the host. This can't be undone.`
          }
          action="Delete"
          onConfirm={() => remove.run(asking.path)}
          onClose={onClose}
        />
      );
    case "Replace":
      return (
        <ConfirmDialog
          title={`Replace ${asking.names.join(", ")}?`}
          description={`The current version in ${asking.folder} will be lost.`}
          action="Replace"
          onConfirm={() =>
            Effect.sync(() => {
              onReplace(asking.folder, asking.files);
            })
          }
          onClose={onClose}
        />
      );
  }
}
