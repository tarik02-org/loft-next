import { useCommands } from "@loft/client/commands/offers";
import { useShortcuts, withKeys } from "@loft/client/commands/context";
import { useSpeechModels } from "@loft/client/queries/models";
import type { Taken } from "@loft/client/speech/dictations";
import { useDictation } from "@loft/client/speech/useDictation";
import { hideEvident } from "@loft/domain/evidentSecret";
import type { ModelId } from "@loft/domain/Model";
import { NOTHING } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";
import { partId } from "@loft/domain/SettingsPart";
import { LONGEST_RECORDING, MOST_AROUND } from "@loft/domain/speech";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import { speechModelIn, speechModelsIn } from "@loft/domain/speechModels";
import type { Banner } from "@loft/ui/Banners";
import { Button } from "@loft/ui/button";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { MenuButton } from "@loft/ui/ContextMenu";
import { DictationBar } from "@loft/ui/DictationBar";
import { cn } from "@loft/ui/utils";
import { bringsKeyboard } from "@loft/ui/useIsPhone";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Excerpt from "@loft/utils/Excerpt";
import { ChevronDownIcon, MicIcon, MicOffIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import type { ReactNode, RefObject } from "react";

import { calledIn } from "@loft/client/models/choicesOfOne";
import { isRunByKey } from "#/commands/byKey.ts";
import { useHolding } from "#/components/composer/useHolding.ts";
import type { EditorHandle } from "#/components/editor/Editor.tsx";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { useConversation, useInFront } from "#/dock/panel.ts";
import { TOASTS } from "#/message/telling.ts";

/** What says who writes down what is spoken into a field. */
export interface SpeaksTo {
  /** Tells this draft from all others: each new thread has one that is called the same. */
  readonly key: string;
  /** Whose settings hold, and what it is counted for. */
  readonly at: SpeechPlace;
  /** What holds there. */
  readonly settings: Settings.Resolved;
  /** The model that the thread uses, or is to use. */
  readonly uses: ModelId | undefined;
  /** Called as somebody begins to speak, before there is a word in the draft. */
  readonly onBegin?: (() => void) | undefined;
}

interface DictatingOptions extends SpeaksTo {
  /** What the message is kept by until it is sent. */
  readonly draft: string;
  readonly isDisabled: boolean;
  /** Takes what is written out of the field, to be sent with what is said. */
  readonly take: () => Taken;
  /** Whether sending it so is offered. */
  readonly canSend: boolean;
  readonly editor: RefObject<EditorHandle | null>;
  /** All of the field, with its buttons. */
  readonly around: RefObject<HTMLElement | null>;
}

interface Dictating {
  /** In the place of the buttons while somebody speaks or waits for the text. */
  readonly bar: ReactNode;
  /** Whether its button is held down, which has to stay beside the bar then: another one would not hear the end. */
  readonly isHeld: boolean;
  /** Begins it; nothing where no model can write it down. */
  readonly button: ReactNode;
  /** What is not written down yet, and somebody has to decide about. */
  readonly banners: ReadonlyArray<Banner>;
}

const WRITTEN_IN = "input, textarea, [contenteditable=true]";
const LISTS = "[role=dialog][data-open], [role=menu][data-open], [role=listbox]";

/** Speaking into the message field in place of typing. The text goes to the caret, and nothing is sent by itself. */
export function useDictating({
  draft,
  key,
  at,
  settings,
  uses,
  onBegin,
  isDisabled,
  take,
  canSend,
  editor,
  around,
}: DictatingOptions): Dictating {
  const models = useSpeechModels();
  const openSettings = useOpenSettings();
  const openSource = useOpenSource();
  const { labelOf } = useShortcuts();
  const { isInSight } = useConversation();
  const isShown = useInFront();
  const allowed = speechModelsIn(settings, models);
  const { current, waiting, begin, end, send, drop, again } = useDictation({
    key,
    name: draft,
    isShown,
    tell: TOASTS,
    spoken: () => ({
      at,
      ...(uses === undefined ? {} : { uses }),
      // All of it is looked through first: of a secret that is cut, nobody could tell what it is.
      before: Excerpt.clipEnd(hideEvident(editor.current?.before() ?? ""), MOST_AROUND),
    }),
    take,
    insert: (text) => {
      editor.current?.insertText(text);
      if (isShown && !bringsKeyboard()) {
        editor.current?.focus();
      }
    },
  });
  const isOffered = allowed.length > 0 && settings.speechModel?.value !== NOTHING;
  const canBegin = current === undefined && speechModelIn(settings, models, uses) !== undefined;
  const speak = () => {
    onBegin?.();
    begin();
  };
  const press = () => {
    if (current !== undefined) {
      end();
    } else if (!canBegin) {
      const row = partId("speechModel");
      if (settings.speechModel === undefined) {
        openSettings("general", row);
      } else {
        openSource(settings.speechModel.source, row);
      }
    } else {
      speak();
    }
  };
  const holding = useHolding({
    canBegin,
    onBegin: speak,
    onPress: press,
    onRelease: () => {
      // While the microphone is only coming on, somebody may be asked for leave: it goes on then until it is ended.
      if (current?.phase._tag === "Listening") {
        end();
      }
    },
  });
  const pressKeys = () => {
    if (canBegin && isRunByKey()) {
      holding.byKey();
    }
    press();
  };
  useCommands({ "message.dictate": isOffered && !isDisabled ? pressKeys : undefined }, { when: () => isInSight() });

  const { _tag: phase } = current?.phase ?? {};
  const isHeard = phase === "Opening" || phase === "Listening";
  const dropByKey = useEffectEvent((event: KeyboardEvent) => {
    const isHere = event.target instanceof Node && around.current?.contains(event.target) === true;
    // What was pressed last keeps the focus. Whoever writes elsewhere means that.
    const isElsewhere = event.target instanceof Element && event.target.closest(WRITTEN_IN) !== null;
    if (
      event.key === "Escape" &&
      !event.isComposing &&
      (isHere || !isElsewhere) &&
      document.querySelector(LISTS) === null
    ) {
      // It would stop the agent too.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (current !== undefined) {
        drop(current.id);
      }
    }
  });
  useEffect(() => {
    if (!isHeard) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      dropByKey(event);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isHeard]);

  const keys = labelOf("message.dictate");
  const isHeld = holding.by === "pointer" && current !== undefined;
  return {
    isHeld,
    bar:
      current !== undefined && current.phase._tag !== "Failed" && current.phase._tag !== "Left" ? (
        <DictationBar
          state={current.phase}
          longest={LONGEST_RECORDING}
          endSays={withKeys("Write it down", keys)}
          heldBy={holding.by}
          onEnd={end}
          onSend={
            canSend
              ? () => {
                  send(current.id);
                }
              : undefined
          }
          onDrop={() => {
            drop(current.id);
          }}
        />
      ) : undefined,
    button: isOffered ? (
      <ComposerControl
        aria-label="Dictate"
        title={withKeys("Dictate, or hold to speak", keys)}
        // A finger that is held neither scrolls nor selects.
        className={cn(
          "w-7 touch-none px-0 select-none [-webkit-touch-callout:none]",
          isHeld && "scale-125 rounded-full bg-primary! [&_svg]:text-primary-foreground! [&:active]:scale-125!",
        )}
        data-held=""
        disabled={isDisabled}
        // With the focus the keyboard of a phone would come.
        onMouseDown={(event) => event.preventDefault()}
        {...holding.button}
      >
        <MicIcon />
      </ComposerControl>
    ) : null,
    banners: waiting.map(({ id, seconds, phase: how }): Banner => {
      const isFailed = how._tag === "Failed";
      const isUnsent = isFailed && how.wanted === "Sending";
      return {
        id: `recording ${id}`,
        tone: isFailed ? "error" : "info",
        icon: isFailed ? <MicOffIcon /> : <MicIcon />,
        title: isFailed
          ? isUnsent
            ? "Couldn't send what you said"
            : "Couldn't write down what you said"
          : `A recording of ${Elapsed.clock(seconds)} isn't written down yet`,
        detail: isFailed ? how.detail : undefined,
        role: isFailed ? "alert" : "status",
        actions: (
          <>
            {isFailed && !isUnsent && allowed.length > 1 && (
              <MenuButton
                align="end"
                side="top"
                entries={allowed.map((model) => ({
                  label: calledIn(model),
                  onSelect: () => {
                    again(id, model.id);
                  },
                }))}
                render={<Button size="xs" variant="ghost" />}
              >
                Another model
                <ChevronDownIcon />
              </MenuButton>
            )}
            {!isUnsent && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  again(id);
                }}
              >
                {isFailed ? "Try again" : "Write it down"}
              </Button>
            )}
            {(isUnsent || !isFailed) && canSend && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  send(id);
                }}
              >
                {isUnsent ? "Try again" : "Send as audio"}
              </Button>
            )}
          </>
        ),
        dismiss: {
          label: "Delete the recording",
          run: () => {
            drop(id);
          },
        },
      };
    }),
  };
}
