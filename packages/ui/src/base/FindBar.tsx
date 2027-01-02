import { MAX_WORDS } from "@loft/domain/Search";
import { OWN_KEYS } from "#/page/ownKeys.ts";
import { Tip } from "#/base/Tip.tsx";
import { Button } from "#/base/button.tsx";
import { Spinner } from "#/base/spinner.tsx";
import { InputGroup, InputGroupAddon, InputGroupInput } from "#/base/input-group.tsx";
import { cn } from "#/base/utils.ts";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import type { KeyboardEvent } from "react";

export interface FindBarProps {
  /** What it looks through: `Find in the thread`. */
  readonly label?: string;
  readonly words: string;
  /** The number of the current one, from 1 on, and of all; nothing until it is known. */
  readonly count: { readonly current: number; readonly total: number } | undefined;
  /** Whether somebody has waited for it long enough to be told. */
  readonly isSearching: boolean;
  /** What could not be looked through, so that there may be more of them. */
  readonly lacks?: string | undefined;
  readonly error: string | undefined;
  /** Grows each time it is asked for, also when it is open. */
  readonly asked: number;
  readonly onChange: (words: string) => void;
  /** Nothing once it has looked for long, and those it has are of other words. */
  readonly onStep: ((by: 1 | -1) => void) | undefined;
  readonly onClose: () => void;
}

/** Looks for something in a thread or a file. */
export function FindBar({
  label = "Find in the thread",
  words,
  count,
  isSearching,
  lacks,
  error,
  asked,
  onChange,
  onStep,
  onClose,
}: FindBarProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const take = () => {
      input.current?.focus();
      input.current?.select();
      return document.activeElement === input.current;
    };
    if (take()) {
      return undefined;
    }
    // Its page is hidden until the next frame if it comes to the front just now, and nothing hidden can be focused. No
    // later than that: what else is on the page takes the focus then, unless somebody has a field already.
    const frame = window.requestAnimationFrame(() => {
      take();
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- asked for again, it takes the focus again
  }, [asked]);
  const isMissing = count?.total === 0 && !isSearching && lacks === undefined;
  const step = count !== undefined && count.total > 0 ? onStep : undefined;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "Enter" && event.target === input.current) {
      event.preventDefault();
      step?.(event.shiftKey ? -1 : 1);
    }
  };
  return (
    <div
      role="presentation"
      className="absolute top-3 right-3 z-40 w-[min(22rem,calc(100%-1.5rem))] transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none"
      onKeyDown={onKeyDown}
    >
      <InputGroup
        variant="popover"
        size="lg"
        role="search"
        aria-label={label}
        className="closes-left:**:[input]:pl-8.5"
      >
        <InputGroupInput
          ref={input}
          type="search"
          size="sm"
          value={words}
          aria-label={label}
          placeholder={label}
          maxLength={MAX_WORDS}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
        {/* Escape closes it from here too, also for who has given that key to a command. */}
        <InputGroupAddon align="inline-end" inset="pill" {...OWN_KEYS}>
          <Tip says={error ?? lacks}>
            <span
              aria-live="polite"
              className={cn(
                "grid min-w-10 justify-items-center text-xs tabular-nums *:col-start-1 *:row-start-1",
                isMissing || error !== undefined ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {error !== undefined ? (
                <span>Failed</span>
              ) : (
                // It keeps its width under the spinner.
                count !== undefined && (
                  <span className={isSearching ? "invisible" : undefined}>
                    {`${count.current}/${count.total}`}
                    {lacks !== undefined && (
                      <>
                        +<span className="sr-only"> {lacks}</span>
                      </>
                    )}
                  </span>
                )
              )}
              {isSearching && error === undefined && (
                <Spinner size="sm" className="self-center" aria-label="Searching" />
              )}
            </span>
          </Tip>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Previous match"
            disabled={step === undefined}
            onClick={() => {
              step?.(-1);
            }}
          >
            <ChevronUpIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Next match"
            disabled={step === undefined}
            onClick={() => {
              step?.(1);
            }}
          >
            <ChevronDownIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            className="closes-left:absolute closes-left:inset-y-0 closes-left:start-1 closes-left:my-auto"
            aria-label="Close"
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
