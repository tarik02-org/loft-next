import { WELL } from "@loft/domain/ConnectionStatus";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { OpenConnectionItemContext } from "@loft/plugin/web/Connections";
import type { Connected } from "@loft/plugin/web/Connections";
import { ConnectionMark } from "@loft/ui/ConnectionStatus";
import { Empty } from "@loft/ui/notes";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { useContext } from "react";
import type { ComponentType } from "react";

import { Choices, Connecting, PageConnections } from "#/components/connections/AddTo.tsx";
import { SPOTS } from "#/components/onboarding/spots.ts";
import type { Selection } from "#/components/connections/AddTo.tsx";
import type { KnownService } from "#/components/connections/KnownConnections.tsx";
import type { Kind } from "#/components/connections/kinds.ts";
import type { Service } from "#/components/connections/service.ts";
import { allServices } from "#/components/connections/services.ts";
import { useIsBack, wayOf } from "#/components/connections/wayOf.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { ServicePage } from "#/components/settings/connections/ServicePage.tsx";
import { PlaceContext } from "#/components/settings/place.tsx";
import { usePlugins } from "#/plugins/plugins.ts";

export interface Item {
  readonly service: Service;
  readonly item: Connected;
}

export function useItemsHere(known: ReadonlyArray<KnownService>): ReadonlyArray<Item> {
  const usable = useIsUsableHere();
  return known.flatMap(({ service, connected }) =>
    connected.filter(({ inZones }) => usable(inZones)).map((item) => ({ service, item })),
  );
}

interface RowsProps {
  readonly title: string;
  readonly rows: ReadonlyArray<Item>;
  readonly overview?: boolean;
}

export function Rows({ title, rows, overview = false }: RowsProps) {
  const openSettings = useOpenSettings();
  const openItem = useContext(OpenConnectionItemContext);
  const place = useContext(PlaceContext);
  return (
    <SettingsSection ref={SPOTS.connections.ref} compact id={overview ? title : null} title={title} count={rows.length}>
      {rows.length === 0 && <Empty>None in this zone.</Empty>}
      {rows.map(({ service, item }) => (
        <SettingsRow
          key={`${service.name}:${item.key}`}
          id={`${service.name}:${item.key}`}
          title={overview ? item.title : (item.name ?? item.title)}
          icon={item.icon ?? service.icon}
          description={item.detail}
          state={<ConnectionMark state={item.state ?? WELL} />}
          onOpen={() => {
            if (service.Item !== undefined && openItem !== undefined) {
              openItem(item.key);
            } else {
              openSettings(service.name, item.key, place);
            }
          }}
        />
      ))}
    </SettingsSection>
  );
}

function KindPage({ title, ...selection }: Selection & { readonly title: string }) {
  const { known } = selection;
  const isSearched = useIsSearched();
  const isBack = useIsBack();
  const rows = useItemsHere(known);
  // Services with pages of their own are found there, and what can be connected is found by its name.
  if (isSearched && (known.length > 1 || known.every(({ connected }) => connected.length === 0))) {
    return null;
  }
  const way = wayOf(known, isBack);
  switch (way._tag) {
    case "Waiting":
      return isSearched ? null : <SettingsOutline />;
    case "Choices":
      return <Choices title={title} {...selection} />;
    case "Service":
      return (
        <div ref={SPOTS.connections.ref} className="flex flex-col gap-8">
          <ServicePage key={way.known.service.name} {...way.known} />
        </div>
      );
    case "Rows":
      return <Rows title={title} rows={rows} />;
  }
}

const BODIES = new Map<SettingsPageId | Kind, ComponentType>();

/** A stable body for each page, also drawn on its own by the settings search. */
export function bodyOfConnections(name: SettingsPageId, kind?: Kind): ComponentType {
  const body =
    BODIES.get(kind ?? name) ??
    function ConnectionBody() {
      const current = useContext(PageConnections);
      const { contributed } = usePlugins();
      const draw = (selection: Selection) =>
        kind !== undefined ? (
          <KindPage title={kind.title} {...selection} />
        ) : (
          selection.known.map((one) => <ServicePage key={one.service.name} {...one} />)
        );
      if (current !== undefined) {
        return draw(current);
      }
      const services = allServices(contributed).filter((one) =>
        kind === undefined ? one.name === name : one.for === kind.for,
      );
      return (
        <Connecting services={services} inspect={kind?.for}>
          {draw}
        </Connecting>
      );
    };
  BODIES.set(kind ?? name, body);
  return body;
}
