import type { ChangesOf } from "@loft/domain/LineComment";
import { fileId } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { RepositoryId, Since } from "@loft/domain/Repository";
import { ViewScope, useView } from "@loft/plugin/client/view";
import { useEnvironments } from "@loft/plugin/client/known";
import { useWanted } from "@loft/plugin/client/wanted";
import { carry } from "@loft/plugin/kit/carried";
import { LINES } from "@loft/plugin/client/lineComments";
import { EnvironmentNotice } from "@loft/plugin/kit/EnvironmentNotice";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useLines } from "@loft/plugin/web/Lines";
import { usePlaceEntries } from "@loft/plugin/web/Entries";
import { useStart } from "@loft/plugin/client/start";
import { showHidden } from "@loft/domain/hiddenText";
import { DiffStat } from "@loft/ui/DiffStat";
import { bring } from "@loft/ui/later";
import { OpenMentionContext } from "@loft/ui/MentionChip";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { ChangesOutline } from "@loft/ui/Outline";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@loft/ui/menu";
import { Said } from "@loft/ui/parts";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Schema from "effect/Schema";
import { ArrowRightIcon, ChevronDownIcon, RefreshCwIcon } from "lucide-react";
import { useContext, useEffect, useEffectEvent } from "react";
import type { ReactNode } from "react";

import type { Changes, Checkout } from "../Changes.ts";
import { useCheckouts } from "../client/changes.ts";
import { picturesThere } from "../client/changedPictures.ts";
import { carriedChanges } from "../client/changesShown.ts";
import { ChangesPane } from "@loft/plugin/kit/ChangesPane";
import { useCheckoutChanges } from "../client/checkoutChanges.ts";
import { wantedCheckout } from "../client/wantedCheckout.ts";

const SCOPES: Readonly<Record<Since, string>> = { branch: "Changes", commit: "Uncommitted" };
/** With a library that is not small. */
const loadReader = bring(() => import("@loft/ui/patch").then(({ loadedFrom }) => loadedFrom));
const isSince = Schema.is(Since);
const Chosen = Schema.NullOr(RepositoryId);

interface ChangesTabProps {
  readonly projectId: ProjectId;
  /** Whether it is in sight: it is looked for changes only then. */
  readonly shown: boolean;
}

/** What has changed in the repositories a project works in. */
export function ChangesTab({ projectId, shown }: ChangesTabProps) {
  const goTo = useGoTo();
  const start = useStart();
  const checkouts = useCheckouts(projectId, shown);
  const [chosen, setChosen] = useView("repository", Chosen, null);
  const [since, setSince] = useView("since", Since, "commit");
  const all = checkouts.data ?? [];
  const current = all.find(({ id }) => id === chosen) ?? all[0];
  const { wanted: wantedLines } = useLines();
  const wanted = useWanted(wantedLines, LINES)?.of;
  const choose = useEffectEvent((of: ChangesOf | undefined, known: typeof checkouts.data) => {
    if (of?._tag === "Repository" && known?.some(({ id }) => id === of.id) === true) {
      setChosen(of.id);
      setSince(of.since);
    }
  });
  useEffect(() => {
    choose(wanted, checkouts.data);
  }, [wanted, checkouts.data]);

  const pressed = useWanted(wantedCheckout, projectId);
  const lead = useEffectEvent((to: NonNullable<typeof pressed>) => {
    setChosen(to.id);
    if (to.since !== undefined) {
      setSince(to.since);
    }
    wantedCheckout.done(projectId, to);
  });
  useEffect(() => {
    if (pressed !== undefined) {
      lead(pressed);
    }
  }, [pressed]);

  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      {current === undefined && checkouts.isPending ? (
        <ChangesOutline />
      ) : current === undefined ? (
        <Said>
          {checkouts.data === undefined ? (
            checkouts.error !== null && (
              <span className="wrap-anywhere text-error-foreground">{checkouts.error.message}</span>
            )
          ) : (
            <span className="grid justify-items-center gap-3">
              Repositories in the project's folders appear here.
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  start(goTo.project(projectId));
                }}
              >
                Open the project
              </Button>
            </span>
          )}
        </Said>
      ) : (
        <ViewScope key={`${current.id} ${since}`} name={`${current.id} ${since}`}>
          <Shown
            projectId={projectId}
            checkout={current}
            since={since}
            shown={shown}
            onSince={setSince}
            pickers={
              <>
                <ScopePicker since={since} onChange={setSince} />
                <CheckoutPicker all={all} current={current} onChoose={setChosen} />
              </>
            }
          />
        </ViewScope>
      )}
    </div>
  );
}

function ScopePicker({ since, onChange }: { readonly since: Since; readonly onChange: (since: Since) => void }) {
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="xs" variant="secondary" />}
        className="max-w-full min-w-14 shrink"
        aria-label={`Which changes: ${SCOPES[since]}`}
      >
        <span className="truncate">{SCOPES[since]}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup
          value={since}
          onValueChange={(value: unknown) => {
            if (isSince(value)) {
              onChange(value);
            }
          }}
        >
          <MenuRadioItem value="branch" closeOnClick>
            {SCOPES.branch}
          </MenuRadioItem>
          <MenuRadioItem value="commit" closeOnClick>
            {SCOPES.commit}
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

interface CheckoutPickerProps {
  readonly all: ReadonlyArray<Checkout>;
  readonly current: Checkout;
  readonly onChoose: (id: Checkout["id"]) => void;
}

function CheckoutPicker({ all, current, onChoose }: CheckoutPickerProps) {
  return (
    <Menu>
      <Tip says={current.path} whenCut>
        <MenuTrigger
          render={<Button size="xs" variant="ghost-muted" />}
          className="max-w-48 min-w-14 shrink"
          aria-label={`Repository: ${PosixPath.name(current.path)}`}
        >
          <span className="truncate">{PosixPath.name(current.path)}</span>
          <ChevronDownIcon className="size-3.5 shrink-0 opacity-70" />
        </MenuTrigger>
      </Tip>
      <MenuPopup align="start" className="max-h-80 max-w-96">
        <MenuRadioGroup
          value={current.id}
          onValueChange={(value: unknown) => {
            const next = all.find(({ id }) => id === value);
            if (next !== undefined) {
              onChoose(next.id);
            }
          }}
        >
          {all.map(({ id, path, environment }) => (
            <MenuRadioItem key={id} value={id} closeOnClick>
              <span className="flex min-w-0 items-center gap-3">
                <span className="min-w-0 truncate">{PosixPath.name(path)}</span>
                <Tip says={path} isBesideList side="right">
                  <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">{environment}</span>
                </Tip>
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

interface ShownProps {
  readonly projectId: ProjectId;
  readonly checkout: Checkout;
  readonly since: Since;
  readonly shown: boolean;
  readonly onSince: (since: Since) => void;
  readonly pickers: ReactNode;
}

function Shown({ projectId, checkout, since, shown, onSince, pickers }: ShownProps) {
  const openMention = useContext(OpenMentionContext);
  const placeEntries = usePlaceEntries();
  const environment = useEnvironments().find(({ id }) => id === checkout.environmentId);
  const entries = environment === undefined ? [] : placeEntries({ environment, path: checkout.path });
  const isPhone = useIsPhone();
  const { wanted: wantedLines } = useLines();
  const shownChanges = useCheckoutChanges({ checkout, since, shown, loadReader, wantedLines, onSince });
  const { changes, error, loaded, errors, added, removed, isReading, isPlaced } = shownChanges;
  const { readAgain, load, setIsSearched, readWhole, onMissing } = shownChanges;
  return (
    <ChangesPane
      of={{ _tag: "Repository", id: checkout.id, since }}
      files={changes?.files}
      loaded={loaded}
      errors={errors}
      problem={error === null ? undefined : <EnvironmentNotice environmentId={checkout.environmentId} error={error} />}
      nothing={since === "commit" ? "No uncommitted changes." : "No changes on this branch."}
      isCut={changes?.isCut === true}
      isReady={isPlaced}
      left={
        <>
          {pickers}
          {/* On a phone the head of the tab says it. */}
          {changes !== undefined && !isPhone && <Refs changes={changes} />}
        </>
      }
      before={
        <>
          {changes !== undefined && changes.files.length > 0 && (
            <span className="contents @max-[30rem]/diff-header:hidden">
              <DiffStat added={added} removed={removed} className="mr-1 text-2xs" inline />
            </span>
          )}
          {entries.map(({ label, icon: Icon, onSelect }) => (
            <Button key={label} size="icon-sm" variant="ghost" aria-label={label} title={label} onClick={onSelect}>
              {Icon !== undefined && <Icon className="size-3.5" />}
            </Button>
          ))}
          <Button size="icon-sm" variant="ghost" aria-label="Refresh" title="Refresh" onClick={readAgain}>
            <RefreshCwIcon aria-hidden className={cn("size-3.5", isReading && "motion-safe:animate-spin")} />
          </Button>
        </>
      }
      canHideSpaces
      onNear={load}
      onLook={setIsSearched}
      readWhole={readWhole}
      onOpen={(path) => {
        const id = fileId(projectId, { place: { _tag: "Repository", repositoryId: checkout.id }, path });
        openMention?.({ kind: "file", id });
      }}
      pictures={(path) => {
        const file = changes?.files.find((one) => one.path === path);
        const patch = loaded.get(path)?.source;
        return file === undefined || patch === undefined
          ? undefined
          : picturesThere({ projectId, checkoutId: checkout.id }, file, patch);
      }}
      onCarry={(transfer, paths) => {
        carry(transfer, carriedChanges(projectId, checkout, paths));
      }}
      onMissing={onMissing}
    />
  );
}

/** The branch, and what it is compared with. */
function Refs({ changes: { branch, base } }: { readonly changes: Changes }) {
  const head = branch === null ? "No branch" : showHidden(branch);
  return (
    <Tip says={base === null ? head : `${head} → ${showHidden(base)}`} whenCut>
      <div className="flex min-w-0 items-center gap-2 overflow-hidden px-1 text-xs text-muted-foreground @max-[14rem]/diff-refs:hidden">
        <span className="max-w-48 min-w-0 truncate">{head}</span>
        {base !== null && (
          <>
            <ArrowRightIcon className="size-3.5 shrink-0 opacity-70" />
            <span className="max-w-48 min-w-0 truncate">{showHidden(base)}</span>
          </>
        )}
      </div>
    </Tip>
  );
}
