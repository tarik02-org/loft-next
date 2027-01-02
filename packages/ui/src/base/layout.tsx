import type { ReactNode } from "react";

import { cn } from "#/base/utils.ts";

// What things are laid out and written with where one screen is for more than the web app. They take words of the design and
// no classes, so that another app can have them by the same names.

const TONES = { muted: "text-muted-foreground", error: "text-error-foreground" } as const;

interface TextProps {
  /** Without it, that of the text around it. */
  readonly tone?: keyof typeof TONES;
  /** Stays in one line, and is cut where that ends. Otherwise it goes on below, also within a long word. */
  readonly isCut?: boolean;
  /** Takes the room that is left in a row. */
  readonly grows?: boolean;
  /** A paragraph in the middle, for what is said in the place of something. */
  readonly isCentered?: boolean;
  readonly children: ReactNode;
}

/** Words. One within another has only a tone of its own. */
export const Text = ({ tone, isCut = false, grows = false, isCentered = false, children }: TextProps) => {
  const Tag = isCentered ? "p" : "span";
  return (
    <Tag
      className={cn(
        isCut ? "min-w-0 truncate" : "wrap-anywhere",
        tone !== undefined && TONES[tone],
        grows && "min-w-0 flex-1",
        isCentered && "text-center text-pretty",
      )}
    >
      {children}
    </Tag>
  );
};

interface TabBodyProps {
  /** Has the color of a terminal behind it. */
  readonly isTerminal?: boolean;
  readonly children: ReactNode;
}

/** All of a tab, from its bar down. */
export const TabBody = ({ isTerminal = false, children }: TabBodyProps) => (
  <div className={cn("flex size-full flex-col", isTerminal ? "bg-(--terminal-background)" : "bg-background text-sm")}>
    {children}
  </div>
);

/** The line at the top of a tab: what it is of, and what can be done with that. */
export const TabBar = ({ children }: { readonly children: ReactNode }) => (
  <div className="flex h-9 shrink-0 items-center gap-2 border-b bg-background ps-3 pe-1.5 text-xs max-md:h-12">
    {children}
  </div>
);

/** What a tab shows below its bar, with a little room around it. */
export const TabRoom = ({ children }: { readonly children: ReactNode }) => (
  <div className="flex min-h-0 flex-1 flex-col px-3 pt-1 pb-2">{children}</div>
);

interface TabNoteProps {
  readonly says: string;
  /** What a person can do about it. */
  readonly action?: ReactNode;
}

/** In the place of what is not there. */
export const TabNote = ({ says, action }: TabNoteProps) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-background p-6 text-sm">
    <Text isCentered tone="muted">
      {says}
    </Text>
    {action}
  </div>
);

interface TabLineProps {
  readonly isError?: boolean;
  /** What a person can do about it. */
  readonly action?: ReactNode;
  readonly children: string;
}

/** Said at the lower end of a tab, of what is above it. */
export const TabLine = ({ isError = false, action, children }: TabLineProps) => (
  <div role="status" className="flex shrink-0 items-center gap-2 border-t border-border/60 px-3 py-1.5 text-xs">
    <Text tone={isError ? "error" : "muted"}>{children}</Text>
    {action}
  </div>
);
