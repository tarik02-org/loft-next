import { DialogPresence } from "@loft/ui/dialogs";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { Navigate, useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import { LISTS, pathOf } from "#/components/frame/listed.ts";
import type { Listed } from "#/components/frame/listed.ts";
import { toSettings } from "#/components/frame/SettingsLink.tsx";
import { useGoBack } from "#/components/phone/BackButton.tsx";
import { isListedOver } from "#/components/phone/wayBack.ts";

/** One thing of a list, as its view gets it. */
export interface Opened {
  /** As the address has it, which anybody can write. */
  readonly id: string;
  /** Whether it has all of a phone, and is no dialog. */
  readonly isPage: boolean;
  readonly onClose: () => void;
}

interface OverProps {
  readonly kind: Listed;
  /** With a `key`, so that each begins anew. Nothing where that is no ID at all. */
  readonly children: (opened: Opened) => ReactElement | undefined;
}

/** In a dialog over its list, or over the page where somebody came upon it. It is beside the pages, at the root. */
export function OpenedOver({ kind, children }: OverProps) {
  const search = useSearch({ strict: false });
  const params = useParams({ strict: false });
  const { history } = useRouter();
  const navigate = useNavigate();
  const isPhone = useIsPhone();
  const over = search[kind];
  const id = over ?? params[kind];

  if (isPhone && over !== undefined) {
    return <Navigate to={pathOf(kind, over)} search={toSettings(undefined)} replace />;
  }

  const close = () => {
    if (isListedOver()) {
      history.back();
    } else if (over === undefined) {
      void navigate({ to: LISTS[kind], search: toSettings(undefined), replace: true });
    } else {
      void navigate({ to: ".", search: (now) => ({ ...now, [kind]: undefined }), replace: true });
    }
  };
  // Settings that are opened from it come in its place, and lead back to it.
  const isCovered = search.settings !== undefined || search.projectSettings !== undefined;
  return (
    <DialogPresence>
      {isPhone || isCovered || id === undefined ? undefined : children({ id, isPage: false, onClose: close })}
    </DialogPresence>
  );
}

interface ListOrOneProps extends OverProps {
  readonly list: ReactNode;
}

/** The page of the list, which stays as it is under what is open. On a phone, one thing of it has a page. */
export function ListOrOne({ kind, list, children }: ListOrOneProps) {
  const params = useParams({ strict: false });
  const id = params[kind];
  const navigate = useNavigate();
  const close = useGoBack(() => {
    void navigate({ to: LISTS[kind], search: toSettings(undefined), replace: true });
  });
  const isPhone = useIsPhone();
  return (isPhone && id !== undefined ? children({ id, isPage: true, onClose: close }) : undefined) ?? list;
}
