import { useOfWork } from "@loft/client/queries/together";
import { useShownZone } from "@loft/client/finding/shownZone";
import { ZoneHereContext } from "@loft/plugin/host/zoneHere";
import { Link } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";

import { approvalsFor } from "#/components/frame/indicators.ts";
import type { AppRow } from "#/components/frame/appRows.ts";
import { SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";

interface RowLinkProps extends Pick<ComponentProps<"a">, "onClick" | "ref"> {
  readonly row: AppRow;
  readonly className: string;
  readonly children: ReactNode;
}

/** Leads to the page of a row. It takes what a menu around it gives. */
export const RowLink = ({ row, ...props }: RowLinkProps) =>
  row._tag === "Settings" ? (
    <SettingsLink section={row.section} draggable={false} {...props} />
  ) : (
    // As a link the browser would drag it itself.
    <Link
      {...row.link}
      activeOptions={{ exact: row.hasPagesBelow !== true, includeSearch: false }}
      draggable={false}
      {...props}
    />
  );

interface WaitingInProps {
  readonly rows: ReadonlyArray<AppRow>;
  readonly children: (count: number | undefined) => ReactNode;
}

/** Draws `children` with how much waits for the person in all of these, as far as somebody knows it, and in the zone that is shown. */
export function WaitingIn(props: WaitingInProps) {
  return (
    <ZoneHereContext value={useShownZone()?.id}>
      <Counted {...props} />
    </ZoneHereContext>
  );
}

function Approvals({ kind, children }: { readonly kind: string; readonly children: WaitingInProps["children"] }) {
  const zone = useShownZone();
  const count = useOfWork((work) => approvalsFor(work, kind, zone?.id));
  return children(count);
}

function Counted({ rows, children }: WaitingInProps): ReactNode {
  const [first, ...rest] = rows;
  if (first === undefined) {
    return children(undefined);
  }
  const { plugin, Count } = first;

  const withRest = (count: number | undefined) => (
    <Counted rows={rest}>{(others) => children(count === undefined ? others : count + (others ?? 0))}</Counted>
  );
  if (first.approvalsFor !== undefined) {
    return <Approvals kind={first.approvalsFor}>{withRest}</Approvals>;
  }
  if (Count === undefined) {
    return <Counted rows={rest}>{children}</Counted>;
  }
  return plugin === undefined ? (
    <Count>{withRest}</Count>
  ) : (
    <PluginBoundary plugin={plugin} instead={withRest(undefined)}>
      <Count>{withRest}</Count>
    </PluginBoundary>
  );
}

/** For who hears a row, after its name; nothing where nothing waits. */
export const waitingWords = (count: number | undefined): string =>
  count === undefined || count === 0 ? "" : `. ${count} waiting for you`;
