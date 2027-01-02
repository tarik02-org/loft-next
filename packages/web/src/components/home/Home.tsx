import type * as Effect from "effect/Effect";
import { onFailed } from "@loft/utils/ending";
import type { Written } from "@loft/client/equipment/equipment";
import { useCreateProject } from "@loft/client/queries/projects";
import { useProjectEquipping } from "@loft/client/queries/equipping";
import { useShells } from "@loft/client/queries/terminals";
import { branchNow, knownNow } from "@loft/client/queries/together";
import type { Instance } from "@loft/domain/Instance";
import type * as Project from "@loft/domain/Project";
import type { SpeechPlace } from "@loft/domain/SpeechRpcs";
import type * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { Button } from "@loft/ui/button";
import { useNewPlace } from "@loft/client/drafts/useNewPlace";
import { useNewThread } from "@loft/client/drafts/useNewThread";
import { MESSAGE } from "@loft/client/drafts/threadDrafts";
import { useOtherThread } from "@loft/client/drafts/useThreadDrafts";
import { BookmarkIcon, BoxesIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { ComponentRef } from "react";
import { flushSync } from "react-dom";

import { InDraft } from "@loft/client/drafts/InDraft";
import { namingNow } from "@loft/client/finding/renaming";
import { useZoneForNew } from "@loft/client/finding/shownZone";

import { bannersOf } from "#/components/banners/drawn.tsx";
import { TourChip } from "#/components/onboarding/TourChip.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { Composer } from "#/components/composer/Composer.tsx";
import { SkillCalls } from "#/components/editor/SkillCalls.tsx";
import { canMention, suggested } from "@loft/client/message/mentionable";
import { useServerSkills } from "@loft/client/message/useServerSkills";
import type { StartPlace } from "@loft/client/choosing/environmentChoice";
import { modelIn } from "@loft/client/models/modelChoice";
import { EquipmentMenu } from "#/components/equipment/EquipmentMenu.tsx";
import type { ProjectNaming } from "#/components/home/ProjectStart.tsx";
import { ProjectStart } from "#/components/home/ProjectStart.tsx";
import { PlacePickers } from "#/components/equipment/pickers.tsx";
import { useMainFolders } from "@loft/client/folders/mainFolders";
import type { MainFolders } from "@loft/client/folders/mainFolders";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { AgentPicker } from "#/components/agents/AgentPicker.tsx";
import { handOverTo } from "#/components/home/handOverTo.ts";
import { Leaving, carryAll } from "#/components/home/Leaving.tsx";
import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { NewHead } from "#/components/phone/NewHead.tsx";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { sendOff } from "@loft/ui/flight";
import { cn } from "@loft/ui/utils";
import type { Sent } from "@loft/client/message/sent";
import { leftFor } from "@loft/client/drafts/leftFor";
import { writeOn } from "@loft/client/drafts/writeBack";
import { OpenThreads } from "@loft/client/thread/OpenThreads";
import { useService } from "@loft/plugin/host/services";
import { usePlaceStore } from "@loft/plugin/client/view";
import { FIELD_ROOM } from "#/components/thread/fieldLook.ts";

const NOTHING_GONE: ReadonlyArray<string> = [];

interface HomeProps {
  /** The draft of the thread, also before there is anything in it. */
  readonly id: string;
  /** Shows the thread, in place of this. Somebody may have gone elsewhere: it calls `onOpen` as it does. */
  readonly onStarted: (thread: Thread.Thread, onOpen: () => void) => Effect.Effect<void>;
}

interface NewHomeProps extends HomeProps {
  readonly isNewProject: boolean;
  readonly parentId?: Project.ProjectId | undefined;
}

/** Starts a thread: only a message is needed. */
export const Home = (props: NewHomeProps) => (
  <InDraft id={props.id} at={props.parentId ?? null} isBeside={false} isNewProject={props.isNewProject}>
    <NewHome {...props} />
  </InDraft>
);

function NewHome({ id, parentId, isNewProject, onStarted }: NewHomeProps) {
  const forNew = useZoneForNew();
  const create = useCreateProject();
  const draft = useNewPlace({ id, parentId, forNew });

  // Clearing the last word of a resumed draft removes its row, not its name field.
  const [beganAsProject] = useState(isNewProject || draft.isNewProject);

  return (
    <Start
      id={id}
      gone={draft.gone}
      title="What are we doing?"
      isWithoutTabs
      place={draft.place}
      name={draft.name}
      naming={beganAsProject || draft.isNewProject ? { onName: draft.setName, create } : undefined}
      at={draft.at}
      onEquip={draft.equip}
      folders={draft.folders}
      onSay={draft.say}
      onStarted={onStarted}
    />
  );
}

interface BesideProps extends HomeProps {
  readonly project: Project.Project;
  /** Called once there is something in the draft, and a row for it on every device, or somebody speaks into it. */
  readonly onBegun?: (() => void) | undefined;
}

/** Starts one more thread that shares a project's equipment and files. */
export const HomeBeside = (props: BesideProps) => (
  <InDraft id={props.id} at={props.project.id} isBeside onBegun={props.onBegun}>
    <NewBeside {...props} />
  </InDraft>
);

function NewBeside({ id, project, onBegun, onStarted }: BesideProps) {
  const { equip, say, isBusy } = useProjectEquipping(project);
  const folders = useMainFolders(project);
  const isPhone = useIsPhone();
  const [isSecond] = useState(() => branchNow(project.id)?.isProject === false);
  return (
    <Start
      id={id}
      title="What else?"
      place={{ projectId: project.id }}
      at={project}
      project={project}
      isBusy={isBusy}
      onEquip={equip}
      folders={folders}
      onSay={say}
      onSpeak={onBegun}
      onStarted={(thread, onOpen) => {
        // With a second thread it comes to be a project, which has the name of the first one so far.
        if (!isPhone && isSecond) {
          namingNow.setState({ id: project.id, at: thread.id });
        }
        return onStarted(thread, onOpen);
      }}
    />
  );
}

interface StartProps extends HomeProps {
  /** What was chosen for it and is not there any more. */
  readonly gone?: ReadonlyArray<string>;
  readonly title: string;
  /** Whether it is on a page of its own, and not in a tab. */
  readonly isWithoutTabs?: boolean;
  readonly place: Thread.StartThread["place"];
  /** What it has already, or will have with the first message. */
  readonly at: Written;
  /** None before there is one. */
  readonly project?: Project.Project;
  /** What one is to be called that is made with the message. */
  readonly name?: string | undefined;
  /** Only when the person asked for a new project explicitly. */
  readonly naming?: ProjectNaming | undefined;
  readonly isBusy?: boolean;
  readonly onEquip: (place: StartPlace & { readonly zoneId: ZoneId }) => void;
  /** Where work begins in its environments. */
  readonly folders: MainFolders;
  /** Brings something in, or sends it away. */
  readonly onSay: (instance: Instance, isHere: boolean) => void;
  /** Called as somebody begins to speak into it. */
  readonly onSpeak?: (() => void) | undefined;
}

const Start = (props: StartProps) => (
  <SkillCalls at={props.at}>
    <StartPage {...props} />
  </SkillCalls>
);

function StartPage({
  id,
  gone = NOTHING_GONE,
  title,
  isWithoutTabs = false,
  place,
  at,
  project,
  name,
  naming,
  isBusy = false,
  onEquip,
  folders,
  onSay,
  onSpeak,
  onStarted,
}: StartProps) {
  const { zoneId } = at;
  // One that is made with the message has what its parent says.
  const parentId = project?.id ?? at.parentId;
  const speechAt: SpeechPlace = parentId === null ? { _tag: "Zone", zoneId } : { _tag: "Project", projectId: parentId };
  const thread = useNewThread({ id, place, at, name, gone, onEquip });
  const { settings, offered, choice, equipped, equip, apart, missed, isStarting } = thread;
  const terminals = useShells(project?.id) ?? [];
  const openSettings = useOpenSettings();
  const other = useOtherThread(id);
  const serverSkills = useServerSkills(at, settings);

  const leavingMessage = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const composer = useRef<ComponentRef<typeof Composer>>(null);
  const isCreating = naming?.create.isPending === true;
  const [leaving, setLeaving] = useState<Sent>();
  const isPhone = useIsPhone();
  const isLeaving = leaving !== undefined;
  const isClosed = isStarting || isCreating;
  const written = { store: usePlaceStore(), name: MESSAGE };
  const threads = useService(OpenThreads);
  /** Hands over what is here to the thread. */
  const leaveFor = (sent: Sent, started: Thread.Thread) => {
    const hasFocus = field.current?.contains(document.activeElement) === true;
    carryAll(sent, leavingMessage.current, field.current);
    leftFor.leave(started.id, { sent, hasFocus, isFromPage: isWithoutTabs });
  };
  /** Set while the thread is opened in place of this page: somebody may write until the last moment. */
  const onGone = useRef<() => void>(undefined);
  useLayoutEffect(
    () => () => {
      onGone.current?.();
    },
    [],
  );
  const handOver = (sent: Sent, started: Thread.Thread) =>
    handOverTo(started, {
      sent,
      field,
      isWithoutTabs,
      threads,
      onGone,
      onStarted,
      leave: () => {
        leaveFor(sent, started);
      },
      writeOn: () => {
        writeOn(written, started);
      },
    });

  return (
    <div
      data-start=""
      className={isPhone ? "relative flex size-full min-h-0 flex-col" : "m-auto w-full px-(--workspace-gutter) pb-28"}
    >
      {isPhone && isWithoutTabs && <NewHead draft={id} />}
      {isPhone && isWithoutTabs && <TourChip className="mx-3 mt-2" />}
      {leaving !== undefined && (
        <Leaving sent={leaving} field={field} title={heading} message={leavingMessage} isWithoutTabs={isWithoutTabs} />
      )}
      <div ref={heading} inert={isClosed}>
        {naming === undefined ? (
          <h1 className={cn("mb-6 text-center text-2xl font-semibold tracking-tight", isPhone && "sr-only")}>
            {title}
          </h1>
        ) : (
          <ProjectStart value={equipped} zoneId={zoneId} onChange={equip} {...naming} />
        )}
      </div>
      <div
        ref={(element) => {
          field.current = element;
          const unmark = isWithoutTabs ? SPOTS.composer.ref(element) : undefined;
          return () => {
            field.current = null;
            unmark?.();
          };
        }}
        inert={isCreating}
        className={
          !isPhone
            ? "mx-auto max-w-(--chat-content-max-width)"
            : isLeaving
              ? cn(FIELD_ROOM, "absolute inset-x-0 bottom-0")
              : "flex min-h-0 flex-1 flex-col"
        }
      >
        <Composer
          ref={composer}
          isPage={isPhone && !isLeaving}
          draft={MESSAGE}
          other={other}
          projectId={project?.id}
          zoneId={zoneId}
          writtenIn={thread.writtenIn}
          speaksTo={{ key: id, at: speechAt, settings, uses: modelIn(offered, choice?.model), onBegin: onSpeak }}
          placeholder={isLeaving ? "Add to the running task" : "Ask, or describe a task"}
          disabled={choice === undefined || isClosed}
          model={
            <div className="contents" inert={isClosed}>
              <AgentPicker {...thread.agent} {...(isPhone ? { part: "command" } : {})} />
              <ModelPicker isOfMessage {...offered} value={choice} level={thread.levels} onChange={thread.choose} />
            </div>
          }
          context={
            <div className="contents" inert={isClosed}>
              {isPhone && <AgentPicker {...thread.agent} part="control" />}
              {project === undefined && isWithoutTabs && naming === undefined && (
                <PlacePickers
                  value={equipped}
                  naming={{ next: () => composer.current?.element() }}
                  zoneId={zoneId}
                  onChange={equip}
                />
              )}
              <EquipmentMenu
                at={at}
                value={equipped}
                folders={folders}
                settings={settings}
                isBusy={isBusy}
                onChange={equip}
                onSay={onSay}
              />
              {missed.length > 0 && (
                <span role="status" className="shrink-0 px-1 text-xs whitespace-nowrap text-warning-foreground">
                  No longer available: {missed.join(", ")}
                </span>
              )}
            </div>
          }
          banners={[
            ...(offered.models.length === 0
              ? [
                  {
                    id: "models",
                    tone: "warning" as const,
                    icon: <BoxesIcon />,
                    title: "No models yet",
                    actions: (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          openSettings("apis");
                        }}
                      >
                        Add a provider
                      </Button>
                    ),
                  },
                ]
              : []),
            ...(apart === undefined
              ? []
              : [
                  {
                    id: "apart",
                    tone: "plain" as const,
                    icon: <BookmarkIcon />,
                    title: `Moved to the stash: ${apart.words}`,
                    detail: "Not available in this thread's zone",
                    role: "status" as const,
                    dismiss: { label: "Dismiss", run: apart.forget },
                  },
                ]),
            ...bannersOf([{ title: "Couldn't start the thread", ...thread.trouble }]),
          ]}
          onSuggest={(sign, query) =>
            suggested(knownNow(), { equipment: at, project, terminals, settings }, sign, query, serverSkills.skills)
          }
          canMention={(mention) => canMention(knownNow(), { equipment: at }, mention)}
          ofServers={serverSkills}
          onSend={(message, { draft: left, lifted }) =>
            thread
              .send(message, {
                left,
                onLeave: (sent) => {
                  sendOff(sent.id, lifted);
                  setLeaving(sent);
                },
                handOver,
              })
              .pipe(
                onFailed(() => {
                  // At once, also what the start itself has changed: until then nothing in the field can have the focus.
                  flushSync(() => {
                    setLeaving(undefined);
                  });
                  // It was taken from the field, where the message is again.
                  if (document.activeElement === document.body) {
                    composer.current?.element()?.focus();
                  }
                }),
              )
          }
        />
      </div>
    </div>
  );
}
