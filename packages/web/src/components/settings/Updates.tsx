import { useGeneralSettings } from "@loft/client/queries/settings";
import { useTitleOf } from "@loft/client/queries/broughtThreads";
import {
  useDeveloperMode,
  useGoBack,
  useRestartServer,
  useSayOfUpdates,
  useUpdatables,
  useUpdateState,
} from "@loft/client/queries/updates";
import { credentialNameOf } from "@loft/domain/Credential";
import { withSaid } from "@loft/domain/SettingsChange";
import type { Saying } from "@loft/domain/SettingsChange";
import { LOFT_ITSELF, SKILLS, HARNESSES } from "@loft/domain/Updatable";
import type { UpdatableKind } from "@loft/domain/Updatable";
import { describeSource, usualSource } from "@loft/domain/Update";
import type { RestartMode, UpdateSettings, UpdateSource } from "@loft/domain/Update";
import type { UpdateState } from "@loft/domain/UpdateState";
import { PAGES, UPDATES as PARTS } from "@loft/domain/settingsPages";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence, FormDialog, Modal } from "@loft/ui/dialogs";
import { answerOf } from "@loft/utils/answering";
import { Field, OneOf, text } from "@loft/ui/fields";
import { Problem, State, Unread } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";
import { Link } from "@tanstack/react-router";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";

import type { OwnPage } from "#/components/frame/page.ts";
import { noteStarted } from "#/connection/mayReload.ts";
import { DesktopAppUpdates } from "#/components/settings/DesktopAppUpdates.tsx";
import { ProofForm } from "#/components/settings/ProofForm.tsx";
import { ReleaseAge } from "#/components/settings/ReleaseAge.tsx";
import { UpdatableList } from "#/components/settings/UpdatableList.tsx";
import { UPDATE_MODES } from "#/components/settings/updateParts.tsx";
import { host } from "#/host/here.ts";
import { useDesktop } from "#/host/useDesktop.ts";

const SOURCES = { Stable: "Stable", Nightly: "Nightly", Edge: "Edge", Address: "An address" } as const;
const EDGE = "Each change to Loft, minutes after it's merged and its tests have passed.";

const OPENS =
  "Agents may replace Loft and add plugins, signed or not. What they install can read all your credentials.";

const nameOf = (source: UpdateSource) => (source._tag === "Address" ? source.url : SOURCES[source._tag]);

function Updates() {
  const { shown, changed, problem } = useGeneralSettings();
  const { data: state, error } = useUpdateState({ isLookedAt: true });
  const [choosing, setChoosing] = useState(false);
  const all = useUpdatables({ isLookedAt: true });
  const desktop = useDesktop();
  if (state === undefined || all.data === undefined) {
    const why = error ?? all.error;
    return why === null ? <SettingsOutline sections={[{ count: 4, hasDetail: true }]} /> : <Unread error={why} />;
  }
  const { version, canUpdate, isClustered, restartableServer, isUpdating, build, isDeveloperMode } = state;
  const { updates = {} } = shown;
  const { credential } = updates;
  const from = updates.from ?? usualSource(build?.published ?? version);
  const saying = (said: Saying<UpdateSettings>) => withSaid(shown, { updates: withSaid(updates, said) });
  const kinds = all.data.kinds.filter(({ id }) => canUpdate || id !== LOFT_ITSELF);
  return (
    <>
      <Problem error={problem} />
      <UpdatableList part={PARTS.updates} things={all.data.things} />
      {host.desktop !== undefined && desktop?.app !== undefined && (
        <DesktopAppUpdates app={desktop.app} desktop={host.desktop} />
      )}
      {kinds.length > 0 && <Modes kinds={kinds} isPaused={build?.isApp === false} />}
      <ReleaseAge
        part={PARTS.age}
        updates={updates}
        things={all.data.things}
        onSave={(said) => changed(saying(said))}
      />
      <SettingsSection
        {...PARTS.loft}
        {...(canUpdate || restartableServer !== undefined || build !== null
          ? {}
          : {
              description:
                isClustered === true
                  ? "It runs on several servers, so it can't update or restart itself. Stop all of them, then start the new version on each."
                  : "It was started without its launcher, so it can't update itself.",
            })}
      >
        {build !== null && <BuildRow build={build} isUpdating={canUpdate && isUpdating} />}
        {canUpdate && (
          <SettingsRow
            {...PARTS.from}
            state={
              <span className="truncate text-xs text-muted-foreground">
                {[nameOf(from), ...(credential === undefined ? [] : [credentialNameOf(credential)])].join(", ")}
              </span>
            }
            onOpen={() => {
              setChoosing(true);
            }}
          />
        )}
        {restartableServer !== undefined && (
          <RestartRow
            key={restartableServer}
            canHardRestart={state.canHardRestart}
            server={restartableServer}
            version={version}
            isUpdating={isUpdating}
          />
        )}
        <DeveloperRow isOn={isDeveloperMode} />
      </SettingsSection>
      <DialogPresence>
        {choosing ? (
          <SourceDialog
            from={from}
            credential={credential}
            onSave={(said) => changed(saying(said))}
            onClose={() => {
              setChoosing(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

function RestartRow({
  canHardRestart,
  server,
  version,
  isUpdating,
}: {
  readonly canHardRestart: boolean;
  readonly server: string;
  readonly version: string;
  readonly isUpdating: boolean;
}) {
  const restart = useRestartServer();
  const [asking, setAsking] = useState<RestartMode>();
  const soft = canHardRestart ? "Restart" : "Restart server";
  return (
    <>
      <SettingsRow
        {...PARTS.restart}
        description={version}
        control={
          <div className="flex gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={isUpdating}
              isBusy={restart.variables?.mode === "soft" && (restart.isPending || isUpdating)}
              onClick={() => setAsking("soft")}
            >
              {soft}
            </Button>
            {canHardRestart && (
              <Button size="xs" variant="outline" onClick={() => setAsking("hard")}>
                Hard restart
              </Button>
            )}
          </div>
        }
      />
      <DialogPresence>
        {asking !== undefined ? (
          <ConfirmDialog
            title={asking === "hard" ? "Hard restart?" : `${soft}?`}
            description={
              asking === "hard"
                ? "Loft will stop the launcher and all running versions of Loft. This interrupts active work until your service manager starts Loft again."
                : "Loft will start the same version again. Agents can finish their current step and threads will reconnect."
            }
            action="Restart now"
            onConfirm={() => restart.mutateAsync({ server, mode: asking })}
            onClose={() => setAsking(undefined)}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

interface ModesProps {
  readonly kinds: ReadonlyArray<UpdatableKind>;
  /** A build of an agent stays until a person says otherwise. */
  readonly isPaused: boolean;
}

/** What becomes of newer versions, for each kind of things. */
function Modes({ kinds, isPaused }: ModesProps) {
  const say = useSayOfUpdates();
  return (
    <SettingsSection {...PARTS.mode}>
      {kinds.map(({ id, title, mode: kept, isByHand }) => {
        const mode = say.isPending && say.variables.kind === id ? say.variables.mode : kept;
        return (
          <SettingsRow
            key={id}
            id={null}
            title={title}
            description={
              id === LOFT_ITSELF && isPaused && mode === "itself"
                ? "Paused while an agent's build is running"
                : id === SKILLS
                  ? "Automatic updates can change instructions without your review."
                  : id === HARNESSES
                    ? "New versions may not be tested with Loft."
                    : undefined
            }
            control={
              <Select<UpdatableKind["mode"]>
                aria-label={title}
                value={mode}
                options={[
                  ...(mode === "varies" ? [["varies", "Varies"] as const] : []),
                  ...UPDATE_MODES.filter(([one]) => one !== "itself" || isByHand !== true),
                ]}
                onChange={(next) => {
                  if (next !== "varies") {
                    say.mutate({ kind: id, mode: next }, { failed: "Couldn't save your choice" });
                  }
                }}
              />
            }
          />
        );
      })}
    </SettingsSection>
  );
}

/** Whether agents may do more to Loft itself. It is turned on by a person who shows that it is them. */
function DeveloperRow({ isOn }: { readonly isOn: boolean }) {
  const turn = useDeveloperMode();
  const [isAsking, setIsAsking] = useState(false);
  const close = () => {
    setIsAsking(false);
  };
  return (
    <>
      <SettingsRow
        {...PARTS.developer}
        description={OPENS}
        control={
          <Switch
            size="sm"
            aria-label={PARTS.developer.title}
            checked={isOn}
            disabled={turn.isPending}
            onCheckedChange={(next) => {
              if (next) {
                setIsAsking(true);
              } else {
                turn.mutate(undefined, { failed: "Couldn't turn off developer mode" });
              }
            }}
          />
        }
      />
      <DialogPresence>
        {isAsking ? (
          <Modal onClose={close}>
            <ProofForm
              title="Turn on developer mode?"
              description={OPENS}
              action="Turn on"
              onProof={(proof) => turn.mutateAsync(proof)}
              onSaved={close}
              onCancel={close}
            />
          </Modal>
        ) : undefined}
      </DialogPresence>
    </>
  );
}

interface BuildRowProps {
  readonly build: NonNullable<UpdateState["build"]>;
  /** Whether another version is on its way, which may be the one that it goes back to. */
  readonly isUpdating: boolean;
}

/** What an agent has made and runs now, and the way back from it. */
function BuildRow({ build, isUpdating }: BuildRowProps) {
  const goBack = useGoBack();
  const title = useTitleOf(build.threadId);
  return (
    <SettingsRow
      {...PARTS.build}
      state={build.isOverSigned ? <State tone="warning">Not signed</State> : undefined}
      description={
        <>
          <p>
            {describeSource(build)}
            {build.isApp && " · only the app"}
          </p>
          <p>{build.what}</p>
          From{" "}
          <Link
            to="/threads/$threadId"
            params={{ threadId: build.threadId }}
            search={{ settings: undefined, row: undefined }}
            className="text-foreground underline underline-offset-2"
          >
            {title ?? "a thread"}
          </Link>
        </>
      }
      control={
        <Button
          size="xs"
          variant="outline"
          title={`Go back to ${build.isApp ? "the app of " : ""}${build.published}`}
          isBusy={goBack.isPending || isUpdating}
          onClick={() => {
            noteStarted();
            goBack.mutate(undefined, {
              failed: "Couldn't go back to the previous version",
              // This page is what they want to leave. With another server, it finds out itself whether it fits.
              ...(build.isApp
                ? {
                    onSuccess: () => {
                      window.location.reload();
                    },
                  }
                : {}),
            });
          }}
        >
          {build.isOverSigned ? "Back to signed version" : "Go back"}
        </Button>
      }
    />
  );
}

interface SourceDialogProps {
  readonly from: UpdateSource;
  readonly credential: UpdateSettings["credential"];
  readonly onSave: (said: Saying<UpdateSettings>) => Promise<unknown>;
  readonly onClose: () => void;
}

function SourceDialog({ from, credential, onSave, onClose }: SourceDialogProps) {
  const [chosen, setChosen] = useState(from._tag);
  const token = useCredentialField({
    label: "Credential",
    hint: "Only for private releases. A connected GitHub account works too.",
    none: "None",
    before: credential,
    kinds: ["secret", "oauth"],
    ways: [],
    name: "updates",
    purpose: "Checks for new versions of Loft",
  });
  return (
    <FormDialog
      title="Update channel"
      onClose={onClose}
      onSubmit={(form) => {
        const source: UpdateSource =
          chosen === "Address" ? { _tag: chosen, url: text(form, "url").replace(/\/+$/, "") } : { _tag: chosen };
        return token.save(
          form,
          (ref) => answerOf(() => onSave({ from: source, credential: ref })),
          () => answerOf(() => onSave({ from: source, credential: undefined })),
        );
      }}
    >
      <OneOf
        label="Channel"
        hint={chosen === "Edge" ? EDGE : undefined}
        options={(["Stable", "Nightly", "Edge", "Address"] as const).map((id) => ({ id, name: SOURCES[id] }))}
        value={chosen}
        onChange={setChosen}
      />
      {chosen === "Address" && (
        <Field
          label="Address"
          name="url"
          required
          type="url"
          pattern="https?://.+"
          title="The folder with bundle.json, such as https://example.com/loft"
          placeholder="https://example.com/loft"
          defaultValue={from._tag === "Address" ? from.url : undefined}
        />
      )}
      {token.field}
    </FormDialog>
  );
}

export const updatesPage: OwnPage = {
  ...PAGES.updates,
  icon: DownloadIcon,
  parts: [
    PARTS.updates,
    PARTS.app,
    PARTS.mode,
    PARTS.age,
    PARTS.loft,
    PARTS.build,
    PARTS.from,
    PARTS.restart,
    PARTS.developer,
  ],
  body: Updates,
};
