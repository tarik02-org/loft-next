import { useShortcuts } from "#/commands/context.ts";
import { offerOf } from "#/commands/offers.ts";
import { slashCall, slashFor } from "#/commands/slash.ts";
import type { SlashCall, SlashCommand } from "#/commands/slash.ts";
import type { Telling } from "#/message/telling.ts";
import { withWritten } from "#/message/drafts.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { NOTHING } from "#/message/messageDraft.ts";
import { useProjectCommands } from "#/queries/folders.ts";
import type { useMessageDraft } from "#/message/useMessageDraft.ts";
import type { ProjectId } from "@loft/domain/Project";
import { messageOf } from "@loft/domain/ProjectCommand";
import type { ProjectCommand } from "@loft/domain/ProjectCommand";
import type { ThreadId } from "@loft/domain/Thread";
import type { Command } from "@loft/plugin/client/Command";
import { toMarkdown } from "@loft/domain/toMarkdown";

/** The commands that a message can begin with, as the field needs them. */
export interface SlashCommands {
  /** Those that can be done now and fit what was typed behind the `/`. */
  readonly offered: (query: string) => ReadonlyArray<SlashCommand>;
  /** The command that a message is, if it can be done now. */
  readonly calledIn: (message: string) => SlashCall | undefined;
  /** Does one without a text, and empties the field. */
  readonly run: (command: SlashCommand) => void;
}

interface SlashOptions extends Pick<ReturnType<typeof useMessageDraft>, "change"> {
  readonly threadId: ThreadId | undefined;
  /** Whose folders may have more of them; none before there is one. */
  readonly projectId: ProjectId | undefined;
  readonly draft: MessageDraft | undefined;
  /** Sends another text in the place of what was written, which comes back if it cannot be sent. */
  readonly send: (written: MessageDraft, text: string) => void;
  readonly tell: Telling;
  /** While a message that was sent is written anew. */
  readonly isOff: boolean;
}

export interface SlashHere extends SlashCommands {
  /** Whether a message is a command, also one that can't be done now. */
  readonly isCommand: (message: string) => boolean;
  /** Does the command that a message is, which is no word for the agent. Answers whether it was one. */
  readonly isDone: (message: string) => boolean;
}

const canBeDone = ({ id }: { readonly id: string }) => offerOf(id, false) !== undefined;

const idOf = (word: string) => `project ${word}`;
const ofFile = ({ word, about, takes }: ProjectCommand): Command => ({
  id: idOf(word),
  title: about,
  group: "Project",
  keys: [],
  slash: { word, takes },
});

/** The commands that a message can begin with. Each is done at once or not at all, and never waits or is sent. */
export function useSlashCommands({
  threadId,
  projectId,
  draft,
  change,
  send,
  tell,
  isOff,
}: SlashOptions): SlashHere | undefined {
  const { commands: ofApp } = useShortcuts();
  const files = useProjectCommands(projectId, !isOff && toMarkdown(draft?.document ?? {}).startsWith("/"));
  if (isOff) {
    return undefined;
  }
  const commands = [...ofApp, ...files.map(ofFile)];
  const now = () => [...ofApp.filter(canBeDone), ...files.map(ofFile)];
  const run = ({ command, text }: SlashCall) => {
    const file = files.find(({ word }) => command.id === idOf(word));
    if (file !== undefined) {
      change((current) => ({ ...current, document: null }));
      send(draft ?? NOTHING, messageOf(file, text));
      return;
    }
    const offer = offerOf(command.id, false);
    if (offer === undefined) {
      tell.problem(`/${command.slash.word} isn't available right now`);
      return;
    }
    const document = draft?.document ?? null;
    const giveBack = () => {
      change((since) => withWritten({ ...NOTHING, document }, since));
    };
    // What is beside the text stays for the next message.
    change((current) => ({ ...current, document: null }));
    offer.run({
      text,
      threadId,
      giveBack,
      send: (instead) => {
        send(draft ?? NOTHING, instead);
      },
    });
  };
  return {
    offered: (query) => slashFor(now(), query),
    calledIn: (message) => slashCall(message, now()),
    run: (command) => {
      run({ command, text: "" });
    },
    isCommand: (message) => slashCall(message, commands) !== undefined,
    isDone: (message) => {
      const call = slashCall(message, commands);
      if (call !== undefined) {
        run(call);
      }
      return call !== undefined;
    },
  };
}
