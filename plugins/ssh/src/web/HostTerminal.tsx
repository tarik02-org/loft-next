import { SHOWN_HERE } from "@loft/plugin/client/change";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { TerminalScreen } from "@loft/plugin/kit/TerminalScreen";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import { TabBar, TabBody, TabNote, TabRoom, Text } from "@loft/ui/layout";
import { Waiting } from "@loft/ui/Waiting";
import * as Effect from "effect/Effect";
import { FolderIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import type { TerminalId } from "@loft/domain/Terminal";
import type { HostId } from "../Host.ts";
import { placeOf, wayTo } from "../client/hostRows.ts";
import { useHost, useHosts, useLookAgain, useOpenShell, useShell } from "../client/hosts.ts";
import { FILES_TAB } from "../client/tabs.ts";
import { TrustHostDialog } from "./TrustHost.tsx";

interface HostTerminalProps {
  readonly hostId: HostId;
  /** The ID that the tab has for it; `null` for the page of the host. */
  readonly tab: string | null;
  /** Where it begins, if not where one is after signing in. */
  readonly folder?: string | undefined;
  readonly onOpen: (address: TabAddress) => void;
}

export function HostTerminal({ hostId, tab, folder, onOpen }: HostTerminalProps) {
  const hosts = useHosts();
  const host = useHost(hostId);
  const shell = useShell(hostId, tab);
  const open = useOpenShell();
  const look = useLookAgain();
  const start = useStart();
  const [ended, setEnded] = useState<TerminalId>();
  const [trusting, setTrusting] = useState<"first" | "anew">();
  /** One that was closed elsewhere is not opened once more by who still shows it. */
  const [hasHadOne, setHasHadOne] = useState(false);
  if (shell !== null && shell !== undefined && !hasHadOne) {
    setHasHadOne(true);
  }
  const wanted = { id: hostId, tab, ...(folder === undefined ? {} : { folder }) };
  const openShell = (instead: TerminalId | null) => {
    open.mutate({ ...wanted, instead }, { failed: SHOWN_HERE });
  };
  const isMissing = shell === null && !hasHadOne;
  const startFirst = useEffectEvent(() => {
    openShell(null);
  });
  useEffect(() => {
    if (isMissing) {
      startFirst();
    }
  }, [isMissing]);
  const terminalId = shell?.terminalId;
  const hasEnded = terminalId !== undefined && ended === terminalId;
  const connectAgain = () => {
    start(
      Effect.flatMap(look.run(hostId), (found) =>
        found === null
          ? Effect.asVoid(open.run({ ...wanted, instead: terminalId ?? null }))
          : Effect.sync(() => {
              setTrusting("anew");
            }),
      ).pipe(orTell("Couldn't open the terminal")),
    );
  };
  const untrusted = terminalId === undefined ? open.data?.untrusted : undefined;
  return (
    <TabBody isTerminal>
      <TabBar>
        {host !== undefined && (
          <Text isCut grows>
            {placeOf(host)}
            <Text tone="muted"> {wayTo(hosts, host)}</Text>
          </Text>
        )}
        {hasEnded && (
          <Button size="xs" className="max-md:h-9" isBusy={look.isPending || open.isPending} onClick={connectAgain}>
            Connect again
          </Button>
        )}
        <Button
          size="icon-xs"
          className="max-md:size-11 max-md:[&_svg]:size-5"
          variant="ghost-muted"
          title="Files"
          aria-label="Files"
          onClick={() => {
            onOpen(FILES_TAB.at({ hostId }));
          }}
        >
          <FolderIcon />
        </Button>
      </TabBar>
      {terminalId !== undefined ? (
        <TabRoom>
          <TerminalScreen
            key={terminalId}
            terminalId={terminalId}
            whenLost="The terminal ended when Loft's server stopped"
            onEnd={() => {
              setEnded(terminalId);
            }}
          />
        </TabRoom>
      ) : untrusted !== undefined ? (
        <TabNote
          says={`The host key of ${untrusted} isn't trusted yet.`}
          action={
            <Button
              onClick={() => {
                setTrusting("first");
              }}
            >
              Trust…
            </Button>
          }
        />
      ) : open.error !== null ? (
        <TabNote
          says={open.error.message}
          action={
            <Button
              isBusy={open.isPending}
              onClick={() => {
                openShell(null);
              }}
            >
              Try again
            </Button>
          }
        />
      ) : (
        <Waiting className="flex-1" />
      )}
      <DialogPresence>
        {trusting === undefined ? undefined : (
          <TrustHostDialog
            hostId={hostId}
            isAnew={trusting === "anew"}
            onTrusted={() => {
              openShell(terminalId ?? null);
            }}
            onClose={() => {
              setTrusting(undefined);
            }}
          />
        )}
      </DialogPresence>
    </TabBody>
  );
}
