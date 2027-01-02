// The frame of the settings, for them and for what stands in their place while their code is on the way.

export const ROOM = "fixed inset-0 z-50 flex items-center justify-center md:p-6 lg:p-10";
export const WINDOW =
  "relative isolate flex size-full min-h-0 min-w-0 overflow-hidden bg-background max-md:pt-(--safe-top) md:max-h-[60rem] md:max-w-[72rem] md:rounded-2xl md:border md:shadow-2xl/40";
export const NAV =
  "flex w-60 shrink-0 flex-col border-e bg-sidebar max-md:w-full max-md:border-e-0 max-md:bg-background";
export const SCROLLED = "min-h-0 flex-1 overflow-y-auto overscroll-y-contain";
export const PAGE =
  "mx-auto flex min-h-full w-full max-w-3xl flex-col gap-8 px-3 pt-5 pb-12 sm:px-6 max-md:gap-5 max-sm:px-2 max-md:pt-3 max-md:pb-[calc(var(--safe-bottom)+--spacing(12))]";
/** That window, for one page without a list of others at its side. */
export const OF_ONE_PAGE = "flex-col md:max-w-[57rem]";
