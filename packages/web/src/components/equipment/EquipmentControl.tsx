import { useEnvironmentChoice } from "@loft/client/choosing/environmentChoice";
import type { StartPlace } from "@loft/client/choosing/environmentChoice";
import type { OfThread } from "@loft/client/choosing/equipmentChoice";
import type { KnownEnvironment } from "@loft/client/equipment/environments";
import { folderName } from "@loft/client/files/folders";
import type { MainFolders } from "@loft/client/folders/mainFolders";
import { useCreateMachine } from "@loft/client/queries/machines";
import type { EnvironmentId } from "@loft/domain/Environment";
import { ENV, refOf } from "@loft/domain/Equipment";
import type * as Project from "@loft/domain/Project";
import type { Template, TemplateId } from "@loft/domain/Template";
import type { Thread } from "@loft/domain/Thread";
import type * as Zone from "@loft/domain/Zone";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { useClosedByBack } from "@loft/ui/closing";
import { ComposerPicker, ControlRowsContext } from "@loft/ui/ComposerControl";
import { DialogPresence } from "@loft/ui/dialogs";
import { MENTION_ICONS } from "@loft/ui/MentionChip";
import { Sheet } from "@loft/ui/Sheet";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import { ChevronDownIcon, ChevronLeftIcon, ServerIcon } from "lucide-react";
import { useContext, useState } from "react";

import { useOfferedTemplates } from "#/components/environments/newWays.ts";
import type { NewWay } from "#/components/environments/newWays.ts";
import { passable } from "#/components/environments/pastLimit.ts";
import { EquipmentList } from "#/components/equipment/EquipmentList.tsx";
import type { ShownEquipment } from "#/components/equipment/EquipmentList.tsx";
import { FolderButton } from "#/components/equipment/EnvironmentRow.tsx";
import type { Making } from "#/components/equipment/NewRows.tsx";
import { FolderBrowser } from "#/components/folders/FolderBrowser.tsx";
import { OwnFolders } from "#/components/folders/OwnFolders.tsx";
import { NewEnvironmentDialog } from "#/components/kit/laterDialogs.ts";

/** How the list was opened. It is another one each time. */
export interface Opened {
  /** What is searched there at first. */
  readonly words: string;
  /** Where it begins. */
  readonly at: "environments" | "equipment";
}

export interface ControlOfEnvironments {
  readonly value: StartPlace;
  /** The project's, once it has one. */
  readonly zoneId: Zone.ZoneId;
  /**
   * Where one made from a template belongs. None can be made before there is a project. Where that is inside of is not
   * chosen here: it would move with all in it.
   */
  readonly projectId?: Project.ProjectId | undefined;
  /** In which folder of each work begins. Without it, nobody is asked for one. */
  readonly folders?: MainFolders;
  /** For the message field of a thread: what is chosen is for that alone. */
  readonly ofThread?: OfThread & Pick<Thread, "id">;
  readonly onChange: (value: StartPlace) => void;
}

interface EquipmentControlProps extends ControlOfEnvironments {
  readonly opened: Opened | undefined;
  readonly onOpened: (opened: Opened | undefined) => void;
  /** What there is besides the environments. Without it, those are all that is chosen here. */
  readonly equipment?: ShownEquipment & { /** The names of what agents have. */ readonly here: ReadonlyArray<string> };
  readonly isWithoutControl?: boolean;
}

const NONE: ReadonlyArray<Template> = [];
const NOTHING: ReadonlyArray<string> = [];

const failedBy = (error: Error): Making => {
  const why = passable(error);
  return { _tag: "Failed", why: why ?? error.message, mayPass: why !== undefined };
};

/** What the popup shows: the list, or for one of the environments the folders chosen before, or all that it has. */
type Shown =
  | { readonly _tag: "List"; /** Whose folders were shown before. */ readonly from: EnvironmentId | undefined }
  | { readonly _tag: "Own" | "Browser"; readonly environmentId: EnvironmentId };
const AT_FIRST: Shown = { _tag: "List", from: undefined };

/** Where work is done, in which folder of each environment it begins, and what else there is to work with. */
export function EquipmentControl({
  value,
  zoneId,
  projectId,
  folders,
  ofThread,
  onChange,
  opened,
  onOpened,
  equipment,
  isWithoutControl = false,
}: EquipmentControlProps) {
  const choice = useEnvironmentChoice({ value, zoneId, folders });
  const { beginsIn, called, ownIn } = choice;
  const usual = equipment?.settings.mains.get(ENV)?.value;
  const isUsual = ({ name, isTurnedOff }: KnownEnvironment) => !isTurnedOff && refOf(ENV, name) === usual;
  const attached = choice.attached.toSorted((a, b) => Number(isUsual(b)) - Number(isUsual(a)));
  const { environmentIds } = value;
  const open = opened !== undefined;
  const close = () => {
    onOpened(undefined);
  };
  const [creating, setCreating] = useState<NewWay>();
  const [shown, setShown] = useState(AT_FIRST);
  const [query, setQuery] = useState("");
  /** Those that were attached as it was opened. The rows stay where they are while somebody presses them. */
  const [first, setFirst] = useState(environmentIds);

  const templates = useOfferedTemplates(zoneId);
  const making = useCreateMachine();
  /** What was made since it was opened, by the template. It stays there until then, so that no row moves. */
  const [made, setMade] = useState<ReadonlyMap<TemplateId, EnvironmentId>>(new Map());

  const [begun, setBegun] = useState<Opened>();
  if (opened !== undefined && opened !== begun) {
    setBegun(opened);
    setShown(AT_FIRST);
    setQuery(opened.words);
    setFirst(environmentIds);
    setMade(new Map());
  }

  const isMadeNow = (id: EnvironmentId) => [...made.values()].includes(id);
  const makingOf = ({ id }: Template): Making | undefined => {
    const environmentId = made.get(id);
    if (environmentId !== undefined) {
      return { _tag: "Made", environment: choice.known(environmentId) };
    }
    if (making.variables?.templateId !== id) {
      return undefined;
    }
    return making.isPending ? { _tag: "Asked" } : making.error === null ? undefined : failedBy(making.error);
  };
  const make = ({ id: templateId }: Template, anyway = false) => {
    if (projectId !== undefined && !making.isPending) {
      making.mutate(
        {
          templateId,
          projectId,
          ...(ofThread === undefined ? {} : { threadId: ofThread.id }),
          ...(anyway ? { anyway } : {}),
        },
        {
          failed: SHOWN_HERE,
          onSuccess: ({ id }) => {
            setMade((before) => new Map([...before, [templateId, id]]));
          },
        },
      );
    }
  };

  const offered = choice.offered
    .filter(({ id }) => !isMadeNow(id))
    .toSorted((a, b) => Number(first.includes(b.id)) - Number(first.includes(a.id)));

  const toList = (from: EnvironmentId) => {
    setShown({ _tag: "List", from });
  };
  /** Nobody is asked for one where work does not begin. */
  const hasFolder = (id: EnvironmentId) =>
    folders?.ownIn(id) !== undefined &&
    environmentIds.includes(id) &&
    // One that is still made, or could not be, has none.
    choice.known(id).machine?.state !== "requested";
  const toFolders = (environmentId: EnvironmentId) => {
    setShown({ _tag: ownIn(environmentId).length === 0 ? "Browser" : "Own", environmentId });
  };
  const back = () => {
    if (shown._tag !== "List") {
      const { _tag, environmentId } = shown;
      if (_tag === "Browser" && ownIn(environmentId).length > 0) {
        setShown({ _tag: "Own", environmentId });
      } else {
        toList(environmentId);
      }
    }
  };
  const choose = (environmentId: EnvironmentId, path: string) =>
    Effect.map(folders?.choose(environmentId, path) ?? Effect.void, () => {
      toList(environmentId);
    });

  const isPhone = useIsPhone();
  const isInFolders = shown._tag !== "List";
  useClosedByBack(isPhone && open && isInFolders, back);

  const label = equipment === undefined ? "Environments" : "Equipment";

  const drawn = () => {
    if (folders === undefined || shown._tag === "List") {
      return (
        <EquipmentList
          label={label}
          query={query}
          onQuery={setQuery}
          environments={{
            offered,
            attached: environmentIds,
            first,
            onToggle: (id) => {
              onChange(choice.toggled(id));
            },
            onInto: (id) => {
              if (hasFolder(id)) {
                toFolders(id);
              }
            },
            folderOf: (environment) =>
              hasFolder(environment.id) && (
                <FolderButton
                  name={environment.name}
                  path={beginsIn(environment)}
                  isShort={environment.machine !== undefined}
                  hasFocus={shown._tag === "List" && shown.from === environment.id}
                  onPress={() => {
                    toFolders(environment.id);
                  }}
                />
              ),
          }}
          fresh={{
            templates: projectId === undefined ? NONE : templates,
            makingOf,
            onMake: make,
            onWay: (way) => {
              close();
              setCreating(way);
            },
          }}
          equipment={equipment}
          ofThread={ofThread}
          from={shown._tag === "List" ? shown.from : undefined}
          beginsAtEquipment={begun?.at === "equipment"}
          onLeave={close}
        />
      );
    }

    const { environmentId } = shown;
    const environment = choice.known(environmentId);
    const own = ownIn(environmentId);
    const main = own.find(({ isMain }) => isMain)?.path;
    const { leave } = folders;
    const title = folders.titleAt(environment.name);
    const head = <FoldersHead title={title} onBack={back} />;
    return (
      <div role="group" aria-label={title} className="flex max-h-[inherit] flex-col max-md:min-h-0 max-md:flex-1">
        {shown._tag === "Browser" ? (
          <FolderBrowser
            head={head}
            environmentId={environmentId}
            start={main === undefined ? undefined : PosixPath.parent(main)}
            leaveOut={own.map(({ path }) => path)}
            onChoose={(path) => choose(environmentId, path)}
          />
        ) : (
          <>
            {head}
            <OwnFolders
              own={own}
              none={
                leave && {
                  name: environment.folder === undefined ? "No folder" : folderName(environment.folder),
                  onNone: () => {
                    leave(environmentId);
                    toList(environmentId);
                  },
                }
              }
              onChoose={(path) => choose(environmentId, path)}
              onLook={() => {
                setShown({ _tag: "Browser", environmentId });
              }}
            />
          </>
        )}
      </div>
    );
  };

  const content = (
    <>
      {isPhone && !isInFolders && <h2 className="shrink-0 px-5 pb-1 text-lg font-semibold">{label}</h2>}
      {drawn()}
      {isPhone && !isInFolders && (
        <div className="px-3 pt-1">
          <Button className="h-12 w-full text-base" onClick={close}>
            Done
          </Button>
        </div>
      )}
    </>
  );

  const here = equipment?.here ?? NOTHING;
  const [one, ...others] = attached;
  const isNothing = equipment !== undefined && one === undefined && here.length === 0;
  const named = [...attached.map((each) => called(each, folderName)), ...here];
  const isRow = useContext(ControlRowsContext) !== undefined;
  const words = one === undefined ? "No environment" : called(one, folderName);
  const sheet = { isWhole: equipment !== undefined || isInFolders, label };

  return (
    <>
      {isWithoutControl ? (
        <Sheet {...sheet} open={open} onOpenChange={close}>
          {content}
        </Sheet>
      ) : (
        <ComposerPicker
          open={open}
          onOpenChange={(next, details) => {
            if (!next && details?.reason === "escape-key" && isInFolders) {
              details.cancel();
              back();
              return;
            }
            onOpened(next ? { words: "", at: "environments" } : undefined);
          }}
          control={{
            "aria-label": `${label}: ${isNothing ? "nothing added" : [...(one === undefined ? [words] : []), ...named].join(", ")}`,
            className: "max-w-72",
            rowName: equipment === undefined ? "Environment" : label,
          }}
          trigger={
            <>
              {isNothing ? (
                <MENTION_ICONS.equipment aria-hidden className="size-3" />
              ) : (
                <ServerIcon aria-hidden className="size-3" />
              )}
              {!(isNothing && isRow) && <span className="truncate">{isNothing ? label : words}</span>}
              {others.length > 0 && (
                <span data-more="" className="shrink-0 text-muted-foreground tabular-nums">
                  +{others.length}
                </span>
              )}
              {here.length > 0 && (
                <>
                  <MENTION_ICONS.equipment aria-hidden className="ms-1.5 size-3" />
                  <span className="shrink-0 tabular-nums">{here.length}</span>
                </>
              )}
              <ChevronDownIcon className="size-3.5" />
            </>
          }
          tip={{
            whenCut:
              !isNothing &&
              here.length === 0 &&
              others.length === 0 &&
              (one === undefined || beginsIn(one) === undefined),
            says: isNothing
              ? "What agents can use here"
              : [
                  ...(one === undefined ? [words] : attached.map((each) => called(each, (path) => path))),
                  ...(here.length === 0 ? [] : [here.join(", ")]),
                ].join("\n"),
          }}
          sheet={isPhone && sheet}
          popup={{
            className: cn("max-w-[calc(100vw-2rem)]", folders === undefined ? "w-80" : "w-120"),
            onKeyDown: (event) => {
              if (isInFolders && event.key === "ArrowLeft" && event.target instanceof HTMLButtonElement) {
                back();
              }
            },
          }}
        >
          {content}
        </ComposerPicker>
      )}
      <DialogPresence>
        {creating === undefined ? undefined : (
          <NewEnvironmentDialog
            way={creating}
            zoneId={zoneId}
            onSaved={({ id }) => {
              onChange({ ...value, environmentIds: [...environmentIds, id] });
            }}
            onClose={() => {
              setCreating(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

interface FoldersHeadProps {
  readonly title: string;
  readonly onBack: () => void;
}

/** Over the folders of one environment, which are in place of the list. */
const FoldersHead = ({ title, onBack }: FoldersHeadProps) => (
  <button
    type="button"
    aria-label={`Back from: ${title}`}
    className="flex h-8 w-full shrink-0 cursor-pointer items-center gap-1.5 border-b px-2 text-start text-xs font-medium text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent pointer-coarse:h-10 max-md:h-12 max-md:gap-2 max-md:px-4 max-md:text-base max-md:text-foreground"
    onClick={onBack}
  >
    <ChevronLeftIcon aria-hidden className="size-3.5 shrink-0" />
    <span className="truncate">{title}</span>
  </button>
);
