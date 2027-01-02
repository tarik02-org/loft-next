import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { TabNote } from "@loft/ui/layout";
import { useState } from "react";

import type { HostId } from "../Host.ts";
import { untrustedIn } from "../client/files.ts";
import { TrustHostDialog } from "./TrustHost.tsx";

interface NotThereProps {
  readonly hostId: HostId;
  readonly error: Error;
  readonly isBusy: boolean;
  readonly onAgain: () => void;
}

/** Why a host did not answer, with what a person can do about it. */
export function NotThere({ hostId, error, isBusy, onAgain }: NotThereProps) {
  const [isTrusting, setIsTrusting] = useState(false);
  const untrusted = untrustedIn(error);
  return (
    <>
      <TabNote
        says={untrusted === undefined ? error.message : `The host key of ${untrusted} isn't trusted yet.`}
        action={
          untrusted === undefined ? (
            <Button isBusy={isBusy} onClick={onAgain}>
              Try again
            </Button>
          ) : (
            <Button
              onClick={() => {
                setIsTrusting(true);
              }}
            >
              Trust…
            </Button>
          )
        }
      />
      <DialogPresence>
        {isTrusting ? (
          <TrustHostDialog
            hostId={hostId}
            onTrusted={onAgain}
            onClose={() => {
              setIsTrusting(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}
