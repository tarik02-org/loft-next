import { XIcon } from "lucide-react";

import { Button } from "#/base/button.tsx";

interface UploadRowProps {
  readonly name: string;
  /** Where it goes. */
  readonly path: string;
  /** How much of it is there, from 0 to 1. */
  readonly sent: number;
  readonly onStop: () => void;
}

/** A file that is on its way, below the tree that it goes into. */
export const UploadRow = ({ name, path, sent, onStop }: UploadRowProps) => (
  <div role="status" className="relative flex h-9 shrink-0 items-center gap-2 border-t ps-3 pe-1.5 text-xs">
    <span
      aria-hidden
      className="absolute inset-x-0 top-0 h-0.5 origin-left bg-primary"
      style={{ transform: `scaleX(${sent})` }}
    />
    <span className="min-w-0 flex-1 truncate">{path}</span>
    <span className="text-muted-foreground tabular-nums">{Math.floor(sent * 100)} %</span>
    <Button size="icon-xs" variant="ghost-muted" aria-label={`Stop uploading ${name}`} title="Stop" onClick={onStop}>
      <XIcon />
    </Button>
  </div>
);
