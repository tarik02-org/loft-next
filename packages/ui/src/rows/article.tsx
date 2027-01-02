import { createContext, use, useLayoutEffect, useImperativeHandle, useRef } from "react";
import type { ReactNode, Ref } from "react";

import { Tip } from "#/base/Tip.tsx";
import { cn } from "#/base/utils.ts";
import { FoldChevron } from "#/motion/FoldChevron.tsx";
import { useMovingTitle } from "#/motion/movingTitle.ts";
import { Outline, OutlineBar, OutlineLines } from "#/motion/Outline.tsx";
import type { Kept } from "#/page/kept.ts";
import { useIsPhone } from "#/page/useIsPhone.ts";
import { AnchoredScroll } from "#/scroll/AnchoredScroll.tsx";
import type { AnchoredScrollHandle } from "#/scroll/AnchoredScroll.tsx";
import type { Anchor } from "#/scroll/anchor.ts";
import { OPENS } from "#/text/opens.ts";

// Something to read at length: its title, what there is to know of it, and what was said about it. As in `layout.tsx`, no
// part takes a class, so that another app can have them by the same names.

/** The title goes from the page into the bar as one scrolls. */
const TitleContext = createContext<ReturnType<typeof useMovingTitle> | undefined>(undefined);

interface ArticleProps {
  /** Widths in the size of letters, from the smallest up. `onRooms` is told how many of them there is room for. */
  readonly rooms?: ReadonlyArray<number>;
  readonly onRooms?: (count: number) => void;
  readonly children: ReactNode;
}

export function Article({ rooms, onRooms, children }: ArticleProps) {
  const whole = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (whole.current === null || rooms === undefined || onRooms === undefined) {
      return undefined;
    }
    const letter = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const observer = new ResizeObserver(([entry]) => {
      // One in a tab at the back has no width.
      if (entry !== undefined && entry.contentRect.width > 0) {
        onRooms(rooms.filter((room) => entry.contentRect.width >= room * letter).length);
      }
    });
    observer.observe(whole.current);
    return () => {
      observer.disconnect();
    };
  }, [rooms, onRooms]);
  return (
    <TitleContext value={useMovingTitle()}>
      <div ref={whole} className="flex h-full min-w-0 flex-col bg-background">
        {children}
      </div>
    </TitleContext>
  );
}

interface ComingProps {
  /** Among the buttons of the bar, and not below it. */
  readonly isInBar?: boolean;
  readonly children: ReactNode;
}

/** What comes into sight as one goes to another part of it. */
export const Coming = ({ isInBar = false, children }: ComingProps) => (
  <div
    className={cn(
      "transition-opacity duration-(--fold-duration) motion-safe:starting:opacity-0",
      isInBar ? "flex shrink-0 items-center gap-1" : "flex min-h-0 min-w-0 flex-1 flex-col",
    )}
  >
    {children}
  </div>
);

interface ArticleBarProps {
  readonly sign: ReactNode;
  /** What it is in, where there is much room. */
  readonly place: string;
  /** What it is called in short, which leads to its page. */
  readonly name: ReactNode;
  readonly title: string;
  /** What can be done with it, at the end. */
  readonly children?: ReactNode;
}

/** The only thing that stays while one reads. */
export function ArticleBar({ sign, place, name, title, children }: ArticleBarProps) {
  const moving = use(TitleContext);
  return (
    <div className="@container/bar relative z-10 flex h-10 shrink-0 items-center gap-2 border-b border-border/60 px-3 text-xs max-md:h-12 max-md:pe-0.5 max-md:text-sm">
      {sign}
      <span className="hidden min-w-0 shrink-0 truncate text-muted-foreground @min-[44rem]/bar:inline">{place}</span>
      {useIsPhone() ? (
        // Its name is over the tab there, and its title on the page.
        <span className="flex-1" />
      ) : (
        <>
          {name}
          <span ref={moving?.barRef} className="flex min-w-0 flex-1">
            <Tip says={title} whenCut>
              <span className="min-w-0 origin-top-left truncate font-semibold">{title}</span>
            </Tip>
          </span>
        </>
      )}
      {children}
    </div>
  );
}

export interface ArticleHandle {
  readonly toStart: () => void;
}

interface ArticleScrollProps {
  readonly kept: Kept<Anchor | undefined>;
  readonly handle?: Ref<ArticleHandle>;
  readonly children: ReactNode;
}

/** What scrolls below the bar: an `ArticleTitle`, `Facts` and an `ArticleBody`. */
export function ArticleScroll({ kept, handle, children }: ArticleScrollProps) {
  const scroll = useRef<AnchoredScrollHandle>(null);
  useImperativeHandle(handle, () => ({ toStart: () => scroll.current?.toStart() }), []);
  return (
    <AnchoredScroll
      kept={kept}
      handle={scroll}
      className="[container:item/size] min-h-0 flex-1 overflow-y-auto overscroll-y-contain"
      contentClassName="grid min-h-full grid-cols-1 grid-rows-[auto_auto_1fr] @min-[44rem]/item:grid-cols-[minmax(0,1fr)_13rem] @min-[44rem]/item:grid-rows-[auto_1fr]"
    >
      {children}
    </AnchoredScroll>
  );
}

interface ArticleTitleProps {
  readonly title: string;
  /** Beside it, for who points there. */
  readonly action?: ReactNode;
  /** Who wrote it, and when. */
  readonly children: ReactNode;
}

export const ArticleTitle = ({ title, action, children }: ArticleTitleProps) => (
  <header data-anchor="title" className="group/title min-w-0 px-4 pt-4">
    <div className="flex min-w-0 items-start gap-1.5">
      <h2
        ref={use(TitleContext)?.pageRef}
        className="min-w-0 text-lg leading-snug font-semibold wrap-anywhere text-foreground"
      >
        {title}
      </h2>
      {action}
    </div>
    <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {children}
    </div>
  </header>
);

export const ArticleBody = ({ children }: { readonly children: ReactNode }) => (
  <div className="max-w-5xl min-w-0 space-y-4 px-4 pt-3 pb-6">{children}</div>
);

/** On a phone, what can be done with it as a whole, under the thumb. */
export const ArticleFoot = ({ children }: { readonly children: ReactNode }) => (
  <div className="flex shrink-0 gap-2 border-t border-border/60 p-2 in-data-keyboard:hidden">{children}</div>
);

/** What there is to know of it: a column beside the rest where there is room for one, and a line above it else. */
export const Facts = ({ children }: { readonly children: ReactNode }) => (
  <section
    aria-label="Details"
    data-anchor="about"
    className="flex min-w-0 px-4 pt-3 text-xs @min-[44rem]/item:col-start-2 @min-[44rem]/item:row-span-2 @min-[44rem]/item:row-start-1 @min-[44rem]/item:block @min-[44rem]/item:border-s @min-[44rem]/item:border-border/60 @min-[44rem]/item:p-0"
  >
    {/* As high as the tab, whose size `ArticleScroll` tells: more than that scrolls by itself. */}
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1.5 @min-[44rem]/item:sticky @min-[44rem]/item:top-0 @min-[44rem]/item:max-h-[100cqh] @min-[44rem]/item:flex-col @min-[44rem]/item:flex-nowrap @min-[44rem]/item:items-stretch @min-[44rem]/item:gap-y-4 @min-[44rem]/item:overflow-y-auto @min-[44rem]/item:px-3 @min-[44rem]/item:py-4">
      {children}
    </div>
  </section>
);

interface FactProps {
  readonly label: string;
  /** Beside the label, where that is to be seen. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

export const Fact = ({ label, action, children }: FactProps) => (
  <div role="group" aria-label={label} className="flex min-w-0 items-center gap-1.5 @min-[44rem]/item:block">
    <div className="contents text-muted-foreground @min-[44rem]/item:mb-1.5 @min-[44rem]/item:flex @min-[44rem]/item:min-h-5 @min-[44rem]/item:items-center @min-[44rem]/item:justify-between">
      <span className="hidden @min-[44rem]/item:inline">{label}</span>
      {action}
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</div>
  </div>
);

/** Before facts that a line does not say the name of. */
export const FactLead = ({ children }: { readonly children: string }) => (
  <span aria-hidden className="text-muted-foreground @min-[44rem]/item:hidden">
    {children}
  </span>
);

interface FactPersonProps {
  readonly tip: string;
  readonly face: ReactNode;
  readonly name: string;
  /** What they said. */
  readonly sign: ReactNode;
}

/** Somebody with what they said, whose name is only their picture where there is little room. */
export const FactPerson = ({ tip, face, name, sign }: FactPersonProps) => (
  <Tip says={tip}>
    <span className="flex min-w-0 items-center gap-1.5 @min-[44rem]/item:w-full">
      {face}
      <span className="min-w-0 truncate @max-[28rem]/item:sr-only @min-[44rem]/item:flex-1">{name}</span>
      {sign}
    </span>
  </Tip>
);

interface FactButtonProps {
  readonly tip: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

/** One of several things among facts, which it opens. */
export const FactButton = ({ tip, onPress, children }: FactButtonProps) => (
  <Tip says={tip}>
    <button
      {...OPENS}
      type="button"
      className="inline-flex h-5 max-w-48 min-w-0 cursor-pointer items-center gap-1 rounded-md border border-border/60 px-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      onClick={onPress}
    >
      {children}
    </button>
  </Tip>
);

/** What was said, one below the other. */
export const Talk = ({ children }: { readonly children: ReactNode }) => (
  <section aria-label="Comments" data-anchor="comments" className="space-y-3">
    {children}
  </section>
);

interface FoldLineProps {
  readonly isOpen: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

/** Says what is folded, and unfolds it. */
export const FoldLine = ({ isOpen, onPress, children }: FoldLineProps) => (
  <button
    type="button"
    aria-expanded={isOpen}
    className="flex cursor-pointer items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    onClick={onPress}
  >
    <FoldChevron isOpen={isOpen} className="size-3.5" />
    {children}
  </button>
);

/** Around something that somebody has said. */
export const Card = ({ children }: { readonly children: ReactNode }) => (
  <div className="rounded-lg border border-border">{children}</div>
);

interface CommentProps {
  readonly id: string;
  /** Who wrote it, and when. */
  readonly by: ReactNode;
  /** Beside that: what they thought of all, and what can be done with it. */
  readonly actions?: ReactNode;
  /** Under what it says: what others thought of it. */
  readonly below?: ReactNode;
  readonly children?: ReactNode;
}

export const Comment = ({ id, by, actions, below, children }: CommentProps) => (
  <article data-anchor={id} className="px-3 py-2 text-xs">
    {/* On a phone the name goes before what can be done, which is as wide as fingers are. */}
    <div className="flex min-h-6 min-w-0 items-center gap-2 max-md:flex-wrap">
      <h3 className="flex min-w-0 flex-1 items-center gap-2 text-muted-foreground max-md:basis-40">{by}</h3>
      <span className="ms-auto flex shrink-0 items-center gap-2">{actions}</span>
    </div>
    {children}
    {below}
  </article>
);

/**
 * The outline of one that is not here yet: its bar, its title with what is beside it, what it says, and the talk. On a
 * phone the bar is under them.
 */
export const ArticleOutline = () => (
  <Outline className="flex h-full w-full flex-col bg-background">
    <div aria-hidden className="flex h-10 shrink-0 items-center gap-4 border-b border-border/60 px-4 max-md:hidden">
      <OutlineBar letters={6} />
      <OutlineBar letters={34} />
    </div>
    <div
      aria-hidden
      className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-7 overflow-clip px-4 pt-5"
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <OutlineBar letters={56} className="h-3" />
        <OutlineLines lines={[38]} />
      </div>
      <OutlineLines lines={[92, 86, 95, 40, 0, 88, 64]} />
      {[1, 2, 3].map((n) => (
        <div key={n} className="flex gap-3">
          <span className="outline-bar size-6 shrink-0 rounded-full" />
          <OutlineLines lines={[24, 80, 52]} className="flex-1 pt-1" />
        </div>
      ))}
    </div>
    <div aria-hidden className="hidden shrink-0 gap-2 border-t border-border/60 p-2 max-md:flex">
      {[1, 2].map((n) => (
        <span key={n} className="h-11 flex-1 rounded-md bg-foreground/8" />
      ))}
      <span className="w-11" />
    </div>
  </Outline>
);
