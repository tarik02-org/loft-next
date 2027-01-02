import { partsOf } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { useDraftStore } from "@loft/plugin/client/drafts";
import { useDraft, usePlaceStore } from "@loft/plugin/client/view";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { useState } from "react";

import type { StartPlace } from "#/choosing/environmentChoice.ts";
import type { LevelChoice } from "#/choosing/levelNow.ts";
import { useModelChoice } from "#/choosing/useModelChoice.ts";
import { useSpeechChoice } from "#/choosing/useSpeechChoice.ts";
import { startFromDraft } from "#/drafts/startFromDraft.ts";
import { besideWords, partedFor, putAway } from "#/drafts/stash.ts";
import { MESSAGE } from "#/drafts/threadDrafts.ts";
import { useIsStarting } from "#/drafts/useThreadDrafts.ts";
import type { Written } from "#/equipment/equipment.ts";
import { StartDraft, startOf } from "#/message/drafts.ts";
import type { MessageDraft } from "#/message/drafts.ts";
import { changeMessage } from "#/message/messageDraft.ts";
import type { Sent } from "#/message/sent.ts";
import { modelIn } from "#/models/modelChoice.ts";
import { useCredentials } from "#/queries/lists.ts";
import { useStartThread } from "#/queries/threads.ts";
import { knownNow, useEquipmentLists } from "#/queries/together.ts";

interface NewThreadOptions {
  /** Of the draft. */
  readonly id: string;
  readonly place: Thread.StartThread["place"];
  /** What it has already, or will have with the first message. */
  readonly at: Written;
  /** What a project is to be called that is made with the message. */
  readonly name: string | undefined;
  /** What was chosen for it and is not there any more. */
  readonly gone: ReadonlyArray<string>;
  readonly onEquip: (place: StartPlace & { readonly zoneId: ZoneId }) => void;
}

interface Sends {
  /** What the field had. */
  readonly left: MessageDraft;
  /** As the message leaves its field, before the server is asked. */
  readonly onLeave: (sent: Sent) => void;
  /** Shows the thread in place of the draft. */
  readonly handOver: (sent: Sent, thread: Thread.Thread) => Effect.Effect<void>;
}

/** A thread that its first message starts: what that is written with, and how it is sent. */
export function useNewThread({ id, place, at, name, gone, onEquip }: NewThreadOptions) {
  const { zoneId } = at;
  const lists = useEquipmentLists();
  const writtenIn = { name: "New thread", zoneId };
  const [apart, setApart] = useState<string>();
  const written = { store: usePlaceStore(), name: MESSAGE };
  const credentials = useCredentials();
  const start = useStartThread();
  const drafts = useDraftStore();
  const isStarting = useIsStarting(id);
  const [kept, keep] = useDraft(startOf(MESSAGE), StartDraft);
  const { offered, choice, settings } = useModelChoice(at, zoneId, kept?.choice ?? undefined);
  const level = kept?.level;
  const before = kept?.choice?.model;
  const isModelGone = before !== undefined && !Equal.equals(before, choice?.model);
  const speech = useSpeechChoice({
    settings,
    own: kept?.speechModel,
    uses: modelIn(offered, choice?.model),
    onChoose: (next) => {
      keep({ choice: null, equipment: null, ...kept, speechModel: next });
    },
  });
  const levels: LevelChoice = {
    own: level,
    above: settings.level,
    onChange: (next) => {
      const { level: _before, ...rest } = kept ?? { choice: null, equipment: null };
      keep(next === null ? rest : { ...rest, level: next });
    },
  };
  const equipped: StartPlace = {
    parentId: at.parentId,
    environmentIds: at.environmentIds,
    ...(name === undefined ? {} : { name }),
  };
  return {
    writtenIn,
    settings,
    offered,
    choice,
    choose: (next: NonNullable<StartDraft["choice"]>) => {
      keep({ equipment: null, ...kept, choice: next });
    },
    levels,
    speech,
    equipped,
    /** Has what the message has of another zone wait in the stash, as the new project will not be in that. */
    equip: (next: StartPlace) => {
      const to = next.zoneId ?? lists.projects.find((one) => one.id === next.parentId)?.zoneId ?? zoneId;
      changeMessage(written, (current) => {
        const { goes, stays } = partedFor(current, zoneId, to, { ...knownNow(), credentials });
        if (stays !== undefined) {
          putAway(drafts, { message: stays, from: writtenIn.name, zoneId });
          setApart(besideWords(stays));
        }
        return goes;
      });
      onEquip({ ...next, zoneId: to });
    },
    /** What of the message went to the stash as it got another zone. */
    apart:
      apart === undefined
        ? undefined
        : {
            words: apart,
            forget: () => {
              setApart(undefined);
            },
          },
    missed: [...gone, ...(isModelGone ? [typeof before === "string" ? partsOf(before).name : "profile"] : [])],
    isStarting,
    /** Why it was not started. */
    trouble: { error: start.error, reset: start.reset },
    send: (message: Thread.SendMessage, { left, onLeave, handOver }: Sends) =>
      choice === undefined
        ? Effect.void
        : startFromDraft(drafts, id, {
            left,
            wanted: {
              place,
              ...choice,
              ...(level === undefined ? {} : { level }),
              ...(kept?.speechModel === undefined ? {} : { speechModel: kept.speechModel }),
              message,
            },
            start: start.run,
            onLeave,
            handOver,
          }),
  };
}
