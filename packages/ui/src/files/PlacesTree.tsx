import type { Detail, FolderState } from "@loft/domain/fileTree";
import type { GitStatusEntry } from "@pierre/trees";
import { FileTree } from "@pierre/trees/react";
import { ContextMenu } from "#/base/ContextMenu.tsx";
import type { MenuEntry } from "#/base/ContextMenu.tsx";
import { rowUnder } from "#/files/rowUnder.ts";
import type { Anchor } from "#/scroll/anchor.ts";
import type { Kept } from "#/page/kept.ts";
import { drawAgain, useCarriedRows, useRowHeight, useTree, useTreeView } from "#/scroll/treeView.ts";
import type { CarryRows } from "#/scroll/treeView.ts";
import { useLayoutEffect, useMemo, useRef } from "react";

interface PlacesTreeProps {
  /** The top rows, in this order. */
  readonly labels: ReadonlyArray<string>;
  /** Those that are unfolded and in sight, by their rows; each before what is in it. */
  readonly folders: ReadonlyMap<string, FolderState>;
  readonly marks: ReadonlyArray<GitStatusEntry>;
  /** What is said at the end of a row. */
  readonly detailOf: (treePath: string) => Detail | undefined;
  readonly selected: string | undefined;
  /** The folder that something is dragged over. */
  readonly dropAt: string | undefined;
  readonly kept: Kept<Anchor | undefined>;
  /** What can be done with a row, or with an empty text below all of them. */
  readonly entriesOf?: (treePath: string) => ReadonlyArray<MenuEntry>;
  /** All that are chosen, which may be none. */
  readonly onSelect: (treePaths: ReadonlyArray<string>) => void;
  readonly onCarry: CarryRows;
  /** Told of the row of a folder, with a slash at the end. */
  readonly onFold: (folder: string, isFolded: boolean) => void;
}

/** Places with their folders, which are read once somebody unfolds them. */
export function PlacesTree(props: PlacesTreeProps) {
  const rowHeight = useRowHeight();
  // The order of the top rows is one more thing that a tree is made for.
  return <Rows key={`${rowHeight} ${props.labels.join("/")}`} rowHeight={rowHeight} {...props} />;
}

function Rows({
  labels,
  folders,
  marks,
  detailOf,
  selected,
  dropAt,
  kept,
  rowHeight,
  entriesOf,
  onSelect,
  onCarry,
  onFold,
}: PlacesTreeProps & { readonly rowHeight: number }) {
  // `useTreeView` folds by an effect, which goes by both.
  const known = useMemo(
    () => [
      ...labels.map((label) => `${label}/`),
      ...[...folders].flatMap(([path, { folder }]) =>
        (folder?.entries ?? []).filter(({ kind }) => kind === "directory").map(({ name }) => `${path}${name}/`),
      ),
    ],
    [labels, folders],
  );
  const folded = useMemo(() => new Set(known.filter((path) => !folders.has(path))), [known, folders]);

  // The model asks when it draws a row, long after it was made.
  const latest = useRef({ detailOf, dropAt, onSelect });
  const pointed = useRef<string>(undefined);
  const carried = useCarriedRows(onCarry);
  const model = useTree(
    {
      ...carried.options,
      paths: labels.map((label) => `${label}/`),
      rootOrder: labels,
      flattenEmptyDirectories: false,
      search: false,
      labels: { folderLoading: "Reading…", folderLoadError: "Can't be read" },
      onSelectionChange: (paths) => {
        latest.current.onSelect(paths);
      },
      getRowAttributes: ({ path }) => ({ "data-drop": path === latest.current.dropAt ? "" : undefined }),
      renderRowDecoration: ({ item }) => latest.current.detailOf(item.path) ?? null,
    },
    rowHeight,
    onFold,
  );
  useLayoutEffect(() => {
    latest.current = { detailOf, dropAt, onSelect };
    drawAgain(model);
  }, [detailOf, dropAt, model, onSelect]);
  useLayoutEffect(() => {
    for (const [path, state] of folders) {
      const { folder, error } = state;
      if (model.getItem(path) === null) {
        continue;
      }
      if (folder !== undefined) {
        const inside = folder.entries.map(({ name, kind }) => `${path}${name}${kind === "directory" ? "/" : ""}`);
        // Of those that stay, what is in them stays too.
        model.replaceChildren(path, {
          paths: inside,
          unloadedDirectories: inside.filter((one) => one.endsWith("/")),
        });
      } else if (error === undefined) {
        model.beginChildLoad(path);
      } else if (model.getDirectoryLoadState(path) !== "error") {
        model.beginChildLoad(path).fail(error);
      }
    }
    if (selected === undefined && model.getSelectedPaths().length > 0) {
      model.restoreSelection([], null);
    }
    // Its row may be there only now.
    if (selected !== undefined && model.getItem(selected) !== null && !model.getSelectedPaths().includes(selected)) {
      model.restoreSelection([selected], selected);
      model.scrollToPath(selected, { offset: "nearest" });
    }
  }, [folders, model, selected]);
  useLayoutEffect(() => {
    model.setGitStatus(marks);
  }, [marks, model]);
  const box = useTreeView(model, known, { folded, kept });
  const tree = (
    <div ref={box} className="flex min-h-0 flex-1 flex-col py-1" {...carried.props}>
      <FileTree model={model} aria-label="Files" className="min-h-0 flex-1" />
    </div>
  );
  return entriesOf === undefined ? (
    tree
  ) : (
    <ContextMenu
      render={
        <div
          className="flex min-h-0 flex-1 flex-col"
          role="presentation"
          onContextMenuCapture={({ nativeEvent }) => {
            pointed.current = rowUnder(nativeEvent);
          }}
        />
      }
      entries={() => entriesOf(pointed.current ?? "")}
    >
      {tree}
    </ContextMenu>
  );
}
