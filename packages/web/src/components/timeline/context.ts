import type { ChangedFile } from "@loft/client/timeline/row";
import type { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import type { SpeechOffers } from "@loft/domain/speechModels";
import type { PluginId } from "@loft/domain/Plugin";
import type { Reference } from "@loft/domain/Reference";
import type { Toggles } from "@loft/ui/kept";
import { createContext } from "react";

import type { CitedPart } from "@loft/client/conversation/citing";
import type { ListedPassage } from "#/components/timeline/passages.ts";
import type { MessageChanges } from "@loft/client/drafts/useVersions";
import type { Offered } from "@loft/client/models/modelChoice";

/** What the person pressed to hand something on. */
export interface ForwardFrom {
  /** It is there for as long as the list beside it; a menu is not, and leaves its place. */
  readonly anchor: HTMLElement | DOMRect;
  /** Called as the list closes, with whether the person only took it back. */
  readonly onClosed?: (isBack: boolean) => void;
}

export interface TimelineActions {
  /** The turns, groups, rows and long texts that are open, by their IDs. */
  readonly open: Toggles;
  /** Whether the project has environments: a command that does not say where it runs is in one of them. */
  readonly hasEnvironments: boolean;
  /** Shows the terminal that a command ran in, or the command where that is gone. */
  readonly openTerminal: (callId: CallId) => void;
  /** Goes to a call, and unfolds it. */
  readonly goToCall: (callId: CallId) => void;
  /** Shows the files of the project, where a command without a terminal has worked. */
  readonly openFiles: () => void;
  /** Shows what changed in a turn, at a file if one was chosen. */
  readonly openChanges: ((first: number, file?: ChangedFile) => void) | undefined;
  readonly openThread: (id: Thread.ThreadId) => void;
  /** Goes to the end, and follows it from then on. */
  readonly toEnd: () => void;
  /** Cites something of the conversation in the message being written. */
  readonly cite: (parts: ReadonlyArray<CitedPart>) => void;
  /** What is selected in the conversation now, or what a range has of it. */
  readonly selected: (range?: Range) => ReadonlyArray<CitedPart>;
  /** Asks the person where these are to go, beside what asked for it. */
  readonly forward: (parts: ReadonlyArray<CitedPart>, from: ForwardFrom) => void;
  /** Asks the person what is to be done with these words. */
  readonly goOnWith: (passage: ListedPassage, from: Reference) => void;
  /** Shows what a mark at a message leads to. */
  readonly openMarked: (plugin: PluginId, id: string) => void;
  /** What the thread may go on with. */
  readonly offered: Offered;
  /** What may write down speech there. */
  readonly speechOffers: SpeechOffers;
  /** Nothing before the thread is read. */
  readonly changes: MessageChanges | undefined;
  /** The one whose agent this one works for. */
  readonly asker: Thread.Thread | undefined;
}

export const TimelineContext = createContext<TimelineActions>({
  open: { has: () => false, toggle: () => undefined },
  hasEnvironments: false,
  openTerminal: () => undefined,
  goToCall: () => undefined,
  openFiles: () => undefined,
  openChanges: undefined,
  openThread: () => undefined,
  toEnd: () => undefined,
  cite: () => undefined,
  selected: () => [],
  forward: () => undefined,
  goOnWith: () => undefined,
  openMarked: () => undefined,
  offered: { models: [], profiles: [] },
  speechOffers: { models: [], orders: [] },
  changes: undefined,
  asker: undefined,
});
