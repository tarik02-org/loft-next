import type { Since } from "@loft/domain/Repository";
import { useChangesLooks, useChangesPlace, useFolding } from "@loft/plugin/client/changesView";
import { LINES } from "@loft/plugin/client/lineComments";
import type { WantedLines } from "@loft/plugin/client/lineComments";
import { linesOf } from "@loft/domain/changes";
import { fileToShow } from "@loft/domain/codeAnchor";
import { inTreeOrder } from "@loft/domain/treeOrder";
import { useState } from "react";

import type { Changes, Checkout } from "../Changes.ts";
import { useChanges } from "./changes.ts";
import { canBegin, filesRead } from "./changesShown.ts";
import { usePatches, useReadWholePatch } from "./patches.ts";
import type { LoadReader } from "./patches.ts";

const NOTHING: Changes["files"] = [];

interface CheckoutChangesOptions {
  readonly checkout: Checkout;
  readonly since: Since;
  /** Whether they are in sight: it is looked for changes only then. */
  readonly shown: boolean;
  readonly loadReader: LoadReader;
  /** The lines that somebody is led to. */
  readonly wantedLines: WantedLines;
  /** Goes to other changes of the repository, where somebody is led to lines that are only there. */
  readonly onSince: (since: Since) => void;
}

/** The changes of a repository, read where somebody is, and begun where they were. */
export function useCheckoutChanges({
  checkout,
  since,
  shown,
  loadReader,
  wantedLines,
  onSince,
}: CheckoutChangesOptions) {
  const { spaces } = useChangesLooks();
  const wanted = { since, counted: spaces.isOn ? "all" : "real" } as const;
  const changes = useChanges(checkout.id, wanted, shown);
  // As they are shown: those at the top are read first.
  const files = inTreeOrder(changes.data?.files ?? NOTHING);
  const { folded: foldedByHand, scroll } = useChangesPlace();
  const folded = useFolding(foldedByHand, files);
  const [near, setNear] = useState<ReadonlySet<string>>(new Set());
  const [isSearched, setIsSearched] = useState(false);
  const [first] = useState(scroll.read);
  const start = first === undefined ? undefined : fileToShow(first, files);
  const read = filesRead(files, { near, folded, start, isSearched });
  const patches = usePatches(checkout.id, wanted, read, shown, loadReader);
  const { loaded } = patches;
  const readWhole = useReadWholePatch(checkout.id, wanted, files, loadReader);
  const load = (path: string) => {
    setNear((before) => (before.has(path) ? before : new Set([...before, path])));
  };
  const [isPlaced, setIsPlaced] = useState(false);
  if (!isPlaced && canBegin(files, { folded, start }, patches)) {
    setIsPlaced(true);
  }
  const counted = files.map((file) => linesOf(file, loaded.get(file.path)));
  const sum = (side: "added" | "removed") => counted.reduce((total, lines) => total + (lines?.[side] ?? 0), 0);
  return {
    /** Nothing until they were read once. */
    changes: changes.data,
    error: changes.error,
    loaded,
    errors: patches.errors,
    added: sum("added"),
    removed: sum("removed"),
    isReading: changes.isFetching || patches.isFetching,
    readAgain: () => {
      void changes.refetch();
      patches.refetch();
    },
    /** Whether the view can be drawn, at the place where it was. */
    isPlaced,
    load,
    setIsSearched,
    readWhole,
    onMissing: () => {
      const lines = wantedLines.get(LINES);
      if (since === "branch" || lines?.of._tag !== "Repository") {
        return false;
      }
      // What was committed since is still among the changes of the branch.
      wantedLines.want(LINES, { ...lines, of: { ...lines.of, since: "branch" } });
      onSince("branch");
      return true;
    },
  };
}
