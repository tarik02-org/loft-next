import { MenuButton } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import {
  Menu,
  MenuFilter,
  MenuFilterInput,
  MenuGroup,
  MenuItem,
  MenuItemLabel,
  MenuList,
  MenuPopup,
  MenuTrigger,
} from "@loft/ui/menu";
import * as SearchWords from "@loft/utils/SearchWords";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { PlusIcon } from "lucide-react";
import { createContext, useState } from "react";
import type { ReactNode } from "react";

import { KINDS } from "#/components/connections/kinds.ts";
import { SPOTS } from "#/components/onboarding/spots.ts";
import { KnownConnections } from "#/components/connections/KnownConnections.tsx";
import type { KnownService } from "#/components/connections/KnownConnections.tsx";
import type { Service } from "#/components/connections/service.ts";
import { useIsBack, wayOf } from "#/components/connections/wayOf.ts";
import { PluginDialog } from "#/components/plugins/PluginDialog.tsx";

interface Chosen {
  readonly service: Service;
  readonly which: string;
}

export interface Selection {
  readonly known: ReadonlyArray<KnownService>;
  readonly onChoose: (choice: Chosen) => void;
}

export const PageConnections = createContext<Selection | undefined>(undefined);

interface ConnectingProps {
  readonly services: ReadonlyArray<Service>;
  readonly inspect?: Service["for"] | "all" | undefined;
  readonly children: (selection: Selection) => ReactNode;
}

/** A form can go on after the first connection replaces the choices with a page. */
export function Connecting({ services, inspect, children }: ConnectingProps) {
  const [chosen, onChoose] = useState<Chosen>();
  const close = () => {
    onChoose(undefined);
  };
  return (
    <>
      <KnownConnections services={services} inspect={inspect}>
        {(known) => children({ known, onChoose })}
      </KnownConnections>
      <DialogPresence>
        {chosen === undefined ? undefined : (
          <PluginDialog plugin={chosen.service.plugin} onClose={close}>
            <chosen.service.Add which={chosen.which} onClose={close} />
          </PluginDialog>
        )}
      </DialogPresence>
    </>
  );
}

const offersOf = ({ known, onChoose }: Selection) =>
  known.flatMap(({ service, offered }) =>
    offered.map(({ key, title, icon }) => ({
      key: `${service.name} ${key}`,
      label: title,
      category: service.for,
      icon,
      onSelect: () => {
        onChoose({ service, which: key });
      },
    })),
  );

export const Choices = ({ title, ...selection }: Selection & { readonly title: string }) => (
  <SettingsSection ref={SPOTS.connections.ref} id={null} title={title}>
    {offersOf(selection).map(({ key, label, icon, onSelect }) => (
      <SettingsRow
        key={key}
        id={null}
        title={label}
        icon={icon}
        control={
          <Button size="xs" variant="outline" aria-label={`Connect ${label}`} onClick={onSelect}>
            Connect
          </Button>
        }
      />
    ))}
  </SettingsSection>
);

interface AddToProps extends Selection {
  /** Whether the page itself has the choices while nothing is connected. */
  readonly hasChoices?: boolean;
  readonly label?: string;
}

export function AddTo({ hasChoices = false, label = "Add…", ...selection }: AddToProps) {
  const isBack = useIsBack();
  const offered = offersOf(selection);
  const [only] = offered;
  if (only === undefined || (hasChoices && ["Waiting", "Choices"].includes(wayOf(selection.known, isBack)._tag))) {
    return null;
  }
  const words = (
    <>
      <PlusIcon />
      {label}
    </>
  );
  return offered.length === 1 ? (
    <Button size="xs" variant="outline" onClick={only.onSelect}>
      {words}
    </Button>
  ) : offered.some((one) => one.category !== only.category) ? (
    <ConnectionMenu offered={offered}>{words}</ConnectionMenu>
  ) : (
    <MenuButton entries={offered} render={<Button size="xs" variant="outline" />}>
      {words}
    </MenuButton>
  );
}

function ConnectionMenu({
  offered,
  children,
}: {
  readonly offered: ReturnType<typeof offersOf>;
  readonly children: ReactNode;
}) {
  const [query, setQuery] = useState("");
  const words = SearchWords.of(query);
  const byCategory = Object.groupBy(offered, (offer) => offer.category);
  const sections = Object.groupBy(offered, ({ category }) => (byCategory[category]?.length === 1 ? "other" : category));
  const groups = KINDS.map((kind) => ({
    kind,
    items: (sections[kind.for] ?? []).filter(({ category, label }) =>
      SearchWords.areIn(`${label} ${kind.title} ${KINDS.find((one) => one.for === category)?.title ?? ""}`, words),
    ),
  })).filter(({ items }) => items.length > 0);

  return (
    <MenuFilter filter={null} autoHighlight="always" value={query} onValueChange={setQuery}>
      <Menu
        onOpenChange={() => {
          setQuery("");
        }}
      >
        <MenuTrigger render={<Button size="xs" variant="outline" />}>{children}</MenuTrigger>
        <MenuPopup align="end" className="w-72">
          <MenuFilterInput aria-label="Search connections" placeholder="Search connections" />
          <MenuList className="max-h-[min(36rem,calc(var(--available-height)-4rem))] overflow-y-auto">
            {groups.map(({ kind, items }) => (
              <MenuGroup key={kind.for} heading={kind.title}>
                {items.map(({ key, label, icon: Icon, onSelect }) => (
                  <MenuItem key={key} onClick={onSelect} className="max-md:min-h-11">
                    <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <MenuItemLabel>{label}</MenuItemLabel>
                  </MenuItem>
                ))}
              </MenuGroup>
            ))}
          </MenuList>
          {groups.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>}
        </MenuPopup>
      </Menu>
    </MenuFilter>
  );
}
