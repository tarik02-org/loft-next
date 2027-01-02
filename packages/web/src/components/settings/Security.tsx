import * as Effect from "effect/Effect";
import { useVisits } from "@loft/client/queries/environments";
import { useEnvironments, useLevels, useProjects, useZones } from "@loft/client/queries/lists";
import type * as Domain from "@loft/domain/Auth";
import { PASSWORD_LENGTH } from "@loft/domain/Auth";
import { ACCESSES } from "@loft/domain/TurnedOff";
import { PAGES, SECURITY as PARTS } from "@loft/domain/settingsPages";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import type { SettingsThingsProps } from "@loft/plugin/web/SettingsPage";
import { Things } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence, FORM_WIDTH, FormDialog, Modal, ModalForm, ModalView } from "@loft/ui/dialogs";
import { Field, OneOf, text } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { Note, Problem, State } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import { LockKeyholeIcon } from "lucide-react";
import { useState } from "react";

import {
  useAddPasskey,
  useChangeLimits,
  useChangePassword,
  useCreateToken,
  useEndOtherSessions,
  useEndSession,
  usePasskeys,
  useRemovePasskey,
  useRemoveToken,
  useSessions,
  useSetPassword,
  useTokens,
} from "@loft/client/auth/auth";
import { useAuthStatus } from "@loft/client/auth/entering";
import { useNewTlsKey, useServerKey } from "@loft/client/queries/credentials";
import { hasPasskeys } from "#/connection/passkeys.ts";
import { SPOTS } from "#/components/onboarding/spots.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { LimitsFields } from "#/components/programs/LimitsFields.tsx";
import { WaitingPrograms } from "#/components/programs/WaitingPrograms.tsx";
import { NO_LIMITS_YET, draftOf, limitsOf, limitsText } from "@loft/client/programs/accessLimits";
import { LIFETIMES } from "@loft/client/programs/lifetimes";
import type { Lifetime } from "@loft/client/programs/lifetimes";
import { leadsTo } from "@loft/client/programs/programs";
import { deviceName } from "@loft/client/settings/deviceName";

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const usedText = (at: number | null, now: number): string =>
  at === null ? "Not used yet" : `Used ${Elapsed.ago(at, now)}`;

function Security() {
  return (
    <>
      <WaitingPrograms />
      <Password />
      <Passkeys />
      <Sessions />
      <OwnTls />
      <Tokens />
    </>
  );
}

function Password() {
  const [open, setOpen] = useState(false);
  const change = useChangePassword();
  const set = useSetPassword();
  const isFirst = useAuthStatus().data?.hasNoPassword === true;
  const close = () => {
    setOpen(false);
  };
  return (
    <>
      <SettingsSection {...PARTS.password}>
        <SettingsRow
          id={null}
          title={isFirst ? "Set a password" : "Change password"}
          description={
            isFirst
              ? "The app on this computer signs you in without one. You need it to use Loft in a browser."
              : "This signs out all other browsers. API tokens and passkeys stay."
          }
          onOpen={() => {
            setOpen(true);
          }}
        />
      </SettingsSection>
      <DialogPresence>
        {open ? (
          <FormDialog
            title={isFirst ? "Set a password" : "Change password"}
            {...(isFirst ? {} : { description: "All other browsers will be signed out." })}
            onClose={close}
            onSubmit={(form) => {
              const [current, next] = [form.get("current"), form.get("next")];
              if (next !== form.get("again")) {
                throw new Error("The new passwords don't match");
              }
              if (isFirst && typeof next === "string") {
                return set.run({ next });
              }
              return typeof current === "string" && typeof next === "string"
                ? change.run({ current, next })
                : Effect.void;
            }}
          >
            {!isFirst && (
              <Field label="Current password" name="current" type="password" autoComplete="current-password" required />
            )}
            <Field
              label={isFirst ? "Password" : "New password"}
              name="next"
              type="password"
              autoComplete="new-password"
              required
              minLength={PASSWORD_LENGTH}
              placeholder={`At least ${PASSWORD_LENGTH} characters`}
            />
            <Field
              label={isFirst ? "Repeat password" : "Repeat new password"}
              name="again"
              type="password"
              autoComplete="new-password"
              required
            />
          </FormDialog>
        ) : undefined}
      </DialogPresence>
    </>
  );
}

const NONE: ReadonlyArray<never> = [];

function Passkeys() {
  const { data: passkeys, error } = usePasskeys();
  const add = useAddPasskey();
  const remove = useRemovePasskey();
  const now = useNow();
  return (
    <Things
      ref={SPOTS.passkeys.ref}
      {...PARTS.passkeys}
      {...(hasPasskeys
        ? {}
        : { description: "Passkeys don't work at this address. They need HTTPS and a domain name, or localhost." })}
      empty={passkeys === undefined ? null : "No passkeys yet."}
      error={error}
      opens={() => "nothing"}
      things={passkeys ?? NONE}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      detail={({ host, createdAt, usedAt }) =>
        [host, `Added ${date.format(createdAt)}`, usedText(usedAt, now)].join(" · ")
      }
      dialog={
        hasPasskeys
          ? (_passkey, onClose) => (
              <FormDialog
                title="New passkey"
                description="Your browser will ask for it next."
                onClose={onClose}
                onSubmit={(form) => add.mutateAsync(text(form, "name"))}
              >
                <Field label="Name" name="name" required maxLength={100} placeholder="Laptop" />
              </FormDialog>
            )
          : undefined
      }
      onRemove={({ id }) => remove.mutateAsync(id)}
    />
  );
}

function Sessions() {
  const { data: sessions = NONE, error } = useSessions();
  const end = useEndSession();
  const endOthers = useEndOtherSessions();
  const now = useNow();
  return (
    <>
      <SettingsSection {...PARTS.sessions}>
        {sessions.map(({ id, current, address, userAgent, device, createdAt, seenAt }) => (
          <SettingsRow
            key={id}
            id={null}
            title={device ?? deviceName(userAgent)}
            description={[
              ...(device === null ? [] : ["App"]),
              address,
              `Since ${date.format(createdAt)}`,
              ...(current ? [] : [`Seen ${Elapsed.ago(seenAt, now)}`]),
            ].join(" · ")}
            state={current ? <State tone="good">This browser</State> : undefined}
            control={
              !current && (
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={`Sign out ${device ?? deviceName(userAgent)}`}
                  disabled={end.isPending}
                  onClick={() => {
                    end.mutate(id, { failed: SHOWN_HERE });
                  }}
                >
                  Sign out
                </Button>
              )
            }
          />
        ))}
        {sessions.length > 2 && (
          <SettingsRow
            id={null}
            title="All other browsers"
            description="Only this browser stays signed in."
            control={
              <Button
                size="xs"
                variant="destructive-outline"
                disabled={endOthers.isPending}
                onClick={() => {
                  endOthers.mutate(undefined, { failed: SHOWN_HERE });
                }}
              >
                Sign out all others
              </Button>
            }
          />
        )}
      </SettingsSection>
      <Problem error={error} />
      <Problem error={end.error} />
      <Problem error={endOthers.error} />
    </>
  );
}

/** Nothing where a proxy has the certificate. */
function OwnTls() {
  const { data } = useServerKey();
  const newKey = useNewTlsKey();
  const [isAsking, setIsAsking] = useState(false);
  return (
    data?.answersTls === true && (
      <>
        <SettingsSection {...PARTS.https}>
          <SettingsRow
            id={null}
            title="New key"
            description="It changes automatically once a year."
            onOpen={() => {
              setIsAsking(true);
            }}
          />
        </SettingsSection>
        <DialogPresence>
          {isAsking ? (
            <ConfirmDialog
              title="Give Loft a new key?"
              description="Connected computers, servers and desktop apps switch to the new key automatically. If someone may have a copy of the old key, reconnect any that are offline now: that person could trick them into trusting a different one."
              action="New key"
              onConfirm={() => newKey.mutateAsync(undefined)}
              onClose={() => {
                setIsAsking(false);
              }}
            />
          ) : undefined}
        </DialogPresence>
      </>
    )
  );
}

function Tokens() {
  const { data: tokens, error } = useTokens();
  const remove = useRemoveToken();
  const { isOff, entry } = useTurnedOff(ACCESSES);
  const now = useNow();
  const known = { projects: useProjects(), zones: useZones(), levels: useLevels() };
  const [visits, environments] = [useVisits(), useEnvironments()];
  const isIn = (access: string) => {
    const ids = new Set(visits.filter((visit) => visit.access === access).map(({ environmentId }) => environmentId));
    return environments.filter(({ id }) => ids.has(id)).map(({ name }) => name);
  };
  return (
    <Things
      {...PARTS.tokens}
      learnMore="A script sends it as “Authorization: Bearer …”."
      empty={tokens === undefined ? null : "No tokens yet."}
      error={error}
      // One that reaches everything has nothing to choose.
      opens={({ limits }) => (limits === null ? "nothing" : "change")}
      things={tokens ?? NONE}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      detail={({ name, limits, leadsTo: address, usedAt, expiresAt }) =>
        [
          ...(isIn(name).length === 0 ? [] : [`Connected to ${isIn(name).join(", ")} over SSH`]),
          ...(address === null ? [] : [`Given to ${leadsTo(address).place}`]),
          limitsText(limits, known),
          usedText(usedAt, now),
          expiresAt === null
            ? "Does not expire"
            : `${expiresAt <= now ? "Expired" : "Expires"} ${date.format(expiresAt)}`,
        ].join(" · ")
      }
      state={({ id, expiresAt }) =>
        expiresAt !== null && expiresAt <= now ? (
          <State tone="bad">Expired</State>
        ) : (
          isOff(id) && <State tone="quiet">Turned off</State>
        )
      }
      entries={({ id }) => [entry(id)]}
      warning={() => "Scripts and apps that use it will stop working."}
      dialog={(token, onClose) =>
        token === undefined ? <TokenDialog onClose={onClose} /> : <LimitsDialog token={token} onClose={onClose} />
      }
      onRemove={({ id }) => remove.mutateAsync(id)}
    />
  );
}

/** Changes what one reaches that there is. Its name stands at what it wrote, and stays. */
function LimitsDialog({ token, onClose }: { readonly token: Domain.ApiToken; readonly onClose: () => void }) {
  const change = useChangeLimits();
  const [draft, setDraft] = useState(() => draftOf(token.limits ?? []));
  return (
    <FormDialog
      title={token.name}
      onClose={onClose}
      onSubmit={() => change.mutateAsync({ id: token.id, limits: limitsOf(draft) })}
    >
      <LimitsFields value={draft} onChange={setDraft} />
    </FormDialog>
  );
}

const KINDS = [
  { id: "limited", name: "What I choose" },
  { id: "everything", name: "Everything" },
] as const;

function TokenDialog({ onClose }: { readonly onClose: () => void }) {
  const create = useCreateToken();
  const [lifetime, setLifetime] = useState<Lifetime["id"]>("90");
  const [isLimited, setIsLimited] = useState(true);
  const [draft, setDraft] = useState(NO_LIMITS_YET);
  const [created, setCreated] = useState<Domain.CreatedToken>();
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      {created === undefined ? (
        <ModalForm
          title="New API token"
          onCancel={onClose}
          onSaved={() => undefined}
          onSubmit={(form) => {
            const days = lifetime === "never" ? null : Number(lifetime);
            const limits = isLimited ? limitsOf(draft) : null;
            return Effect.map(create.run({ name: text(form, "name"), limits, days }), setCreated);
          }}
        >
          <Field label="Name" name="name" required maxLength={100} placeholder="backup script" />
          <OneOf
            label="Access"
            options={KINDS}
            value={isLimited ? "limited" : "everything"}
            onChange={(kind) => {
              setIsLimited(kind === "limited");
            }}
          />
          {isLimited ? (
            <LimitsFields value={draft} onChange={setDraft} />
          ) : (
            <Note tone="warning">
              This token can do everything you can: answer requests, use credentials and change settings. It just can't
              change how you sign in.
            </Note>
          )}
          <OneOf label="Expires" options={LIFETIMES} value={lifetime} onChange={setLifetime} />
        </ModalForm>
      ) : (
        <ModalView
          title={created.token.name}
          description="Copy it now. It won't be shown again."
          actions={
            <>
              <CopyButton text={created.secret} label="Copy" words="Copy" size="default" variant="outline" />
              <Button onClick={onClose}>Done</Button>
            </>
          }
          onClose={onClose}
        >
          <Input
            readOnly
            font="mono"
            aria-label="Token"
            value={created.secret}
            onFocus={(event) => {
              event.currentTarget.select();
            }}
          />
        </ModalView>
      )}
    </Modal>
  );
}

function TokensFound({ children }: SettingsThingsProps) {
  return children([
    ...(useTokens().data ?? NONE).map(({ id, name }) => ({ key: id, title: name, detail: "API token" })),
    ...(usePasskeys().data ?? NONE).map(({ id, name }) => ({ key: id, title: name, detail: "Passkey" })),
  ]);
}

export const securityPage: OwnPage = {
  ...PAGES.security,
  icon: LockKeyholeIcon,
  parts: Object.values(PARTS),
  Things: TokensFound,
  body: Security,
};
