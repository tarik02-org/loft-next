import { useThreadEquipping } from "@loft/client/queries/equipping";
import { useShells } from "@loft/client/queries/terminals";
import { useLift, useUpdateThread } from "@loft/client/queries/threads";
import { knownNow } from "@loft/client/queries/together";
import type { EquipmentWord } from "@loft/domain/Equipment";
import type * as Project from "@loft/domain/Project";
import type * as Settings from "@loft/domain/Settings";
import type * as Thread from "@loft/domain/Thread";
import type { ThreadUsage } from "@loft/domain/Usage";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useView } from "@loft/plugin/client/view";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useNow } from "@loft/ui/useNow";
import * as Schema from "effect/Schema";
import { useLayoutEffect, useRef } from "react";
import type { ComponentProps } from "react";

import { useThreadBanners } from "#/components/banners/useThreadBanners.tsx";
import type { Unseen, Untaken } from "#/components/banners/useThreadBanners.tsx";
import type { Trouble } from "@loft/client/message/trouble";
import { HintedComposer } from "#/components/composer/HintedComposer.tsx";
import { canMention, suggested } from "@loft/client/message/mentionable";
import { useServerSkills } from "@loft/client/message/useServerSkills";
import { EnvironmentNotices } from "#/components/environments/EnvironmentNotices.tsx";
import { EquipmentMenu } from "#/components/equipment/EquipmentMenu.tsx";
import { EquipmentPickers } from "#/components/equipment/pickers.tsx";
import { useMainFolders } from "@loft/client/folders/mainFolders";
import { AboveKeyBar } from "#/components/frame/AboveKeyBar.tsx";
import { HandoverLine } from "#/components/handover/HandoverLine.tsx";
import { fieldOf } from "#/components/home/Leaving.tsx";
import { useSpeechChoice } from "@loft/client/choosing/useSpeechChoice";
import type { LevelChoice } from "@loft/client/choosing/levelNow";
import { InsteadLine } from "#/components/models/InsteadLine.tsx";
import { insteadName } from "@loft/client/models/insteadWords";
import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { AsksSigns } from "#/components/plugins/AsksElsewhere.tsx";
import { PluginControls } from "#/components/plugins/PluginControls.tsx";
import { FailoverCard } from "#/components/thread/FailoverCard.tsx";
import { SumUpFirst } from "#/components/thread/SumUpFirst.tsx";
import type { ThreadRun } from "@loft/client/thread/useThreadRun";
import type { useVersions } from "@loft/client/drafts/useVersions";
import { sendOff, takeOver } from "@loft/ui/flight";
import { draftIn } from "@loft/client/message/drafts";
import { sentHere } from "@loft/client/message/sent";
import { useSendHere } from "@loft/client/message/useSendHere";
import { choiceOf } from "@loft/client/models/modelChoice";
import type { Offered } from "@loft/client/models/modelChoice";

/** After which position a conversation is kept as it is for the next message. */
const KeptAt = Schema.NullOr(Schema.Int);

interface ThreadComposerProps {
  readonly thread: Thread.Thread;
  /** As the thread has it. */
  readonly project: Project.Project;
  /** What of that is said for the thread alone. */
  readonly words: ReadonlyArray<EquipmentWord>;
  readonly state: Thread.ThreadState;
  readonly turns: ReadonlyArray<Thread.Turn>;
  readonly usage: ThreadUsage | undefined;
  readonly settings: Settings.Resolved;
  readonly offered: Offered;
  readonly run: ThreadRun;
  /** The message that is written anew, if one is. */
  readonly editing: ReturnType<typeof useVersions>["editing"];
  /** What did not work with the messages above. */
  readonly troubles: ReadonlyArray<Trouble>;
  /** Leads away from a version of a message that the agent did not get, if one is shown. */
  readonly untaken: Untaken | undefined;
  readonly unseen: Unseen | undefined;
  /** Called as a message is sent. */
  readonly onSend: () => void;
}

/** The message field of a thread, with what its agent works with and all that is to be said above it. */
export function ThreadComposer({
  thread,
  project,
  words,
  state,
  turns,
  usage,
  settings,
  offered,
  run,
  editing,
  troubles,
  untaken,
  unseen,
  onSend,
}: ThreadComposerProps) {
  const field = useRef<HTMLDivElement>(null);
  // It may have been started from another page a moment ago, and goes on from what was seen there.
  useLayoutEffect(() => {
    const first = sentHere.to(thread.id)[0];
    return first === undefined || field.current === null ? undefined : takeOver(fieldOf(first), field.current);
  }, [thread.id]);
  const send = useSendHere(thread.id);
  const update = useUpdateThread(thread.id);
  const lift = useLift(thread.id);
  const folders = useMainFolders(project);
  const equipping = useThreadEquipping(thread, project);
  const shells = useShells(project.id);
  const serverSkills = useServerSkills(project, settings);
  const now = useNow();
  const isPhone = useIsPhone();
  const last = turns.at(-1)?.items.at(-1)?.position ?? 0;
  const [keptAt, setKeptAt] = useView("kept-whole", KeptAt, null);
  const { context: size = null, sumsUpFirstFrom = null } = usage ?? {};
  const isForgotten =
    editing === undefined && state !== "running" && sumsUpFirstFrom !== null && sumsUpFirstFrom <= now;
  const isSummedUp = isForgotten && keptAt !== last;
  const banners = useThreadBanners({
    thread,
    project,
    state,
    turns,
    troubles: [
      { title: "Couldn't send your message", ...send },
      ...run.troubles,
      { title: "Couldn't change the thread", ...update },
      { title: "Couldn't change the limit", ...lift },
      ...equipping.troubles,
      ...troubles,
    ],
    goOn: run.goOn,
    untaken,
    unseen,
  });
  const { insteadOf } = thread;
  const instead = insteadOf && { insteadOf, name: insteadName({ ...thread, insteadOf }, offered.models) };
  const level: LevelChoice = {
    own: thread.level,
    above: settings.level,
    turn:
      state === "running"
        ? {
            ...turns.at(-1),
            onLift: ({ id }, isLifted) => {
              lift.mutate({ askerId: id, isLifted }, { failed: SHOWN_HERE });
            },
          }
        : undefined,
    onChange: (next) => {
      update.mutate({ level: next }, { failed: SHOWN_HERE });
    },
  };
  const speech = useSpeechChoice({
    settings,
    own: (update.isPending ? update.variables.speechModel : undefined) ?? thread.speechModel,
    uses: thread.model,
    onChoose: (speechModel) => {
      update.mutate({ speechModel }, { failed: SHOWN_HERE });
    },
  });
  const equipment: ComponentProps<typeof EquipmentMenu> = {
    at: project,
    settings,
    isBusy: equipping.isBusy,
    ofThread: { words, forProject: equipping.forProject },
    onSay: equipping.say,
    onAttach: (id) => {
      equipping.equip({ parentId: project.parentId, environmentIds: [...project.environmentIds, id] });
    },
  };
  const its = editing === undefined ? draftIn(thread.id) : `edit ${thread.id} ${editing.position}`;
  return (
    <div ref={field}>
      {thread.pendingFailover !== undefined &&
        (thread.pendingFailover.phase === "countdown" || thread.pendingFailover.phase === "switch") && (
          <FailoverCard key={thread.pendingFailover.id} threadId={thread.id} pending={thread.pendingFailover} />
        )}
      {isPhone && <EquipmentMenu {...equipment} isWithoutControl />}
      <HintedComposer
        key={editing?.position}
        draft={its}
        editing={editing}
        threadId={thread.id}
        at={last}
        isAtEnd={editing === undefined && state === "idle" && turns.at(-1)?.state === "done"}
        projectId={project.id}
        zoneId={project.zoneId}
        writtenIn={{ name: thread.title, zoneId: project.zoneId }}
        speaksTo={{ key: its, at: { _tag: "Thread", threadId: thread.id }, uses: thread.model, speech }}
        placeholder={
          editing !== undefined ? "Edit your message" : state === "running" ? "Add to the running task" : "Reply"
        }
        model={
          <ModelPicker
            isOfMessage
            canHandOver={turns.length > 0}
            isSubagent={thread.parent !== null}
            insteadOf={instead?.name}
            footer={
              <>
                {instead && <InsteadLine {...instead} />}
                <HandoverLine threadId={thread.id} models={offered.models} />
              </>
            }
            level={level}
            speech={speech}
            {...offered}
            value={update.isPending ? { ...choiceOf(thread), ...update.variables } : choiceOf(thread)}
            onChange={(chosen) => {
              update.mutate(chosen, { failed: SHOWN_HERE });
            }}
          />
        }
        context={
          <>
            <EquipmentPickers
              value={{ parentId: project.parentId, environmentIds: project.environmentIds }}
              zoneId={project.zoneId}
              projectId={project.id}
              folders={folders}
              ofThread={{ id: thread.id, words, forProject: equipping.forProject }}
              onChange={equipping.equip}
            />
            {!isPhone && <EnvironmentNotices environmentIds={project.environmentIds} />}
            <EquipmentMenu {...equipment} />
            <PluginControls thread={thread} project={project} />
            {!isPhone && <AsksSigns threadId={thread.id} />}
          </>
        }
        onSuggest={(sign, query) =>
          suggested(
            knownNow(),
            { equipment: project, project, terminals: shells ?? [], settings },
            sign,
            query,
            serverSkills.skills,
          )
        }
        canMention={(mention) => canMention(knownNow(), { equipment: project }, mention)}
        ofServers={serverSkills}
        before={
          isForgotten &&
          size !== null && (
            <SumUpFirst
              size={size}
              isOn={isSummedUp}
              onChange={(isOn) => {
                setKeptAt(isOn ? null : last);
              }}
            />
          )
        }
        onSend={(written, { draft, lifted }) => {
          onSend();
          if (editing !== undefined) {
            return editing.send(written);
          }
          const message: Thread.SendMessage = isSummedUp ? { ...written, sumUpFirst: true } : written;
          return send.send(message, {
            draft,
            after: last,
            isSteer: state === "running",
            onLeave: ({ id }) => {
              sendOff(id, lifted);
            },
          });
        }}
        onStop={run.stop}
        goOn={editing === undefined ? run.goOn : undefined}
        banners={banners}
      />
      <AboveKeyBar className="mx-auto max-w-(--chat-content-max-width)" />
    </div>
  );
}
