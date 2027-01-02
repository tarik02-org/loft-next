import { showHidden } from "@loft/domain/hiddenText";
import { textIn } from "@loft/plugin/client/Calls";
import type { CallViewProps } from "@loft/plugin/web/Looks";
import { Badge } from "@loft/ui/badge";
import { within } from "@loft/ui/kept";
import { Markdown } from "@loft/ui/Markdown";
import { cn } from "@loft/ui/utils";
import * as Schema from "effect/Schema";
import { PinIcon } from "lucide-react";
import type { ComponentType } from "react";

import { MemoryType } from "../Memory.ts";
import { TYPES } from "./places.ts";

const isMemoryType = Schema.is(MemoryType);

const MONO =
  "font-mono text-(length:--font-size-code,var(--text-2xs)) leading-relaxed wrap-anywhere whitespace-pre-wrap select-text";

const RawFallback = ({ text }: { readonly text: string }) => (
  <pre
    data-find=""
    data-answer=""
    className={cn(MONO, "max-h-80 overflow-auto overscroll-y-contain text-muted-foreground")}
  >
    {showHidden(text)}
  </pre>
);

const ErrorLine = ({ text }: { readonly text: string }) => (
  <p data-find="" data-answer="" className={cn(MONO, "text-destructive")}>
    {showHidden(text)}
  </p>
);

const typeLabel = (value: string | undefined): string | undefined =>
  value === undefined ? undefined : isMemoryType(value) ? TYPES[value] : value;

const unSetOff = (text: string): string =>
  text
    .split("\n")
    .map((line) => (line.startsWith("> ") ? line.slice(2) : line === ">" ? "" : line))
    .join("\n");

interface FoundMemory {
  readonly scope: string;
  readonly name: string;
  readonly description: string;
  readonly type: string;
  readonly id: string;
}

type ParsedSearch =
  | { readonly _tag: "Empty" }
  | { readonly _tag: "Found"; readonly items: ReadonlyArray<FoundMemory>; readonly moreNote?: string };

const SEARCH_LINE = /^- \[([^\]]+)\] ([^:]+): (.*) \((user|feedback|project|reference), id ([^)]+)\)$/;
const SEARCH_MORE =
  /^(?:\d+ more: search again with `offset` \d+|None has all of these words: these are the nearest)\.$/;

function parseMemorySearch(answer: string): ParsedSearch | undefined {
  const trimmed = answer.trim();
  if (trimmed === "No memory.") {
    return { _tag: "Empty" };
  }
  const lines = trimmed.split("\n");
  let moreNote: string | undefined;
  const last = lines.at(-1);
  if (last !== undefined && SEARCH_MORE.test(last)) {
    moreNote = last;
    lines.pop();
  }
  if (lines.length === 0) {
    return undefined;
  }
  const items: Array<FoundMemory> = [];
  for (const line of lines) {
    const matched = SEARCH_LINE.exec(line);
    if (matched === null) {
      return undefined;
    }
    items.push({
      scope: matched[1] ?? "",
      name: matched[2] ?? "",
      description: matched[3] ?? "",
      type: matched[4] ?? "",
      id: matched[5] ?? "",
    });
  }
  return { _tag: "Found", items, ...(moreNote === undefined ? {} : { moreNote }) };
}

function MemorySearchView({ call, answer, isError, isCleaned }: CallViewProps) {
  if (isCleaned || answer === "") {
    return null;
  }
  if (isError) {
    return <ErrorLine text={answer} />;
  }
  const parsed = parseMemorySearch(answer);
  if (parsed === undefined) {
    return <RawFallback text={answer} />;
  }
  const scope = textIn(call, "scope");
  const type = typeLabel(textIn(call, "type"));
  const offset = typeof call.arguments["offset"] === "number" ? call.arguments["offset"] : undefined;
  const chips = [
    ...(scope === undefined ? [] : [scope]),
    ...(type === undefined ? [] : [type]),
    ...(offset !== undefined && offset > 0 ? [`offset ${offset}`] : []),
  ];
  return (
    <div className="my-1 max-h-80 space-y-1.5 overflow-auto overscroll-y-contain text-xs select-text">
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {chips.map((chip) => (
            <Badge key={chip} data-find="" variant="secondary" size="sm" className="h-auto py-0.5 sm:h-auto">
              {chip}
            </Badge>
          ))}
        </div>
      )}
      {parsed._tag === "Empty" ? (
        <p data-find="" data-answer="" className="text-muted-foreground">
          No memory.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-border/60 overflow-hidden rounded-md border border-border/70 bg-muted/45">
            {parsed.items.map((item) => (
              <li key={item.id} className="space-y-0.5 px-2.5 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span data-find="" data-answer="" className="font-mono font-medium wrap-anywhere text-foreground/95">
                    {item.name}
                  </span>
                  <Badge data-find="" data-answer="" variant="secondary" size="sm" className="h-auto py-0 sm:h-auto">
                    {typeLabel(item.type) ?? item.type}
                  </Badge>
                  <Badge
                    data-find=""
                    data-answer=""
                    variant="outline"
                    size="sm"
                    className="h-auto max-w-full py-0 wrap-anywhere whitespace-normal sm:h-auto"
                  >
                    {item.scope}
                  </Badge>
                </div>
                <p data-find="" data-answer="" className="leading-relaxed wrap-anywhere text-muted-foreground">
                  {item.description}
                </p>
              </li>
            ))}
          </ul>
          {parsed.moreNote !== undefined && (
            <p data-find="" data-answer="" className="text-2xs text-muted-foreground">
              {parsed.moreNote}
            </p>
          )}
        </>
      )}
    </div>
  );
}

interface ParsedMemory {
  readonly name: string;
  readonly scope: string;
  readonly version: string;
  readonly type: string;
  readonly isPinned: boolean;
  readonly by?: string;
  readonly description: string;
  readonly body: string;
  readonly origins: ReadonlyArray<{ readonly key: string; readonly text: string }>;
}

const MEMORY_HEAD = /^## (.+?) \[([^\]]+)\]$/;
const MEMORY_META =
  /^id: [^,]+, version: (\d+), type: ([^,]+),( pinned,)? written by (an agent|the person) at ([^,]+), read \d+ times before$/;
const MISSING_NOTE = /^There is none here called .+\.$/;
const ORIGIN_HEAD = /^Origin(?: \(read around a position with `read_thread`\))?:$/;

function parseOneMemory(section: string): ParsedMemory | undefined {
  const lines = section.split("\n");
  const head = MEMORY_HEAD.exec(lines[0] ?? "");
  const meta = MEMORY_META.exec(lines[1] ?? "");
  if (head === null || meta === null) {
    return undefined;
  }
  const rest = lines.slice(2);
  const originIndex = rest.findIndex((line) => ORIGIN_HEAD.test(line));
  const contentLines = originIndex === -1 ? rest : rest.slice(0, originIndex);
  const originLines = originIndex === -1 ? [] : rest.slice(originIndex + 1).filter((line) => line.trim() !== "");

  const splitIndex = contentLines.findIndex((line) => line === "");
  const descLines = splitIndex === -1 ? contentLines : contentLines.slice(0, splitIndex);
  const bodyLines = splitIndex === -1 ? [] : contentLines.slice(splitIndex + 1);
  if (descLines.length === 0 || !descLines.every((line) => line.startsWith("> ") || line === ">")) {
    return undefined;
  }
  const nonEmptyBody = bodyLines.filter((line) => line !== "");
  if (nonEmptyBody.length > 0 && !nonEmptyBody.every((line) => line.startsWith("> ") || line === ">")) {
    return undefined;
  }

  const by = meta[4];
  const seenOrigins = new Map<string, number>();
  const origins = originLines.map((line) => {
    const text = line.replace(/^- /, "").trim();
    const base = text.slice(0, 32);
    const nth = seenOrigins.get(base) ?? 0;
    seenOrigins.set(base, nth + 1);
    return { key: nth === 0 ? base : `${base}#${nth}`, text };
  });
  return {
    name: head[1] ?? "",
    scope: head[2] ?? "",
    version: meta[1] ?? "",
    type: meta[2] ?? "",
    isPinned: meta[3] !== undefined,
    ...(by === undefined ? {} : { by }),
    description: unSetOff(descLines.join("\n")).trim(),
    body: unSetOff(bodyLines.join("\n")).trim(),
    origins,
  };
}

function parseMemoryGet(answer: string):
  | {
      readonly memories: ReadonlyArray<ParsedMemory>;
      readonly missingNote?: string;
    }
  | undefined {
  const trimmed = answer.trim();
  const blocks = trimmed.split(/\n\n(?=## .+? \[[^\]]+\]\n)/);
  let missingNote: string | undefined;
  const lastBlock = blocks.at(-1);
  if (lastBlock !== undefined) {
    const tailIndex = lastBlock.lastIndexOf("\n\n");
    const tail = tailIndex === -1 ? undefined : lastBlock.slice(tailIndex + 2);
    if (tail !== undefined && MISSING_NOTE.test(tail)) {
      missingNote = tail;
      blocks[blocks.length - 1] = lastBlock.slice(0, tailIndex);
    }
  }
  const memories: Array<ParsedMemory> = [];
  for (const block of blocks) {
    const parsed = parseOneMemory(block);
    if (parsed === undefined) {
      return undefined;
    }
    memories.push(parsed);
  }
  return memories.length === 0 ? undefined : { memories, ...(missingNote === undefined ? {} : { missingNote }) };
}

function MemoryGetView({ answer, isError, isCleaned, wraps }: CallViewProps) {
  if (isCleaned || answer === "") {
    return null;
  }
  if (isError) {
    return <ErrorLine text={answer} />;
  }
  const parsed = parseMemoryGet(answer);
  if (parsed === undefined) {
    return <RawFallback text={answer} />;
  }
  return (
    <div className="my-1 max-h-96 space-y-2 overflow-auto overscroll-y-contain text-xs select-text">
      {parsed.memories.map((memory) => (
        <article
          key={`${memory.scope}:${memory.name}`}
          className="overflow-hidden rounded-md border border-border/70 bg-muted/45"
        >
          <header className="space-y-1 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span data-find="" data-answer="" className="font-mono font-medium wrap-anywhere text-foreground">
                {memory.name}
              </span>
              <Badge data-find="" data-answer="" variant="secondary" size="sm" className="h-auto py-0 sm:h-auto">
                {typeLabel(memory.type) ?? memory.type}
              </Badge>
              <Badge
                data-find=""
                data-answer=""
                variant="outline"
                size="sm"
                className="h-auto max-w-full py-0 wrap-anywhere whitespace-normal sm:h-auto"
              >
                {memory.scope}
              </Badge>
              {memory.isPinned && (
                <Badge variant="secondary" size="sm" className="h-auto gap-0.5 py-0 sm:h-auto">
                  <PinIcon aria-hidden className="size-2.5" />
                  Pinned
                </Badge>
              )}
              <span className="font-mono text-2xs text-faint-foreground tabular-nums">v{memory.version}</span>
            </div>
            {memory.description !== "" && (
              <p data-find="" data-answer="" className="wrap-anywhere text-muted-foreground">
                {memory.description}
              </p>
            )}
          </header>
          {memory.body !== "" && (
            <div className="border-t border-border/60 px-3 py-2">
              <Markdown text={memory.body} lineBreaks isAnswer wraps={within(wraps, memory.name)} className="text-xs" />
            </div>
          )}
          {memory.origins.length > 0 && (
            <div className="space-y-0.5 border-t border-border/60 px-3 py-1.5 text-2xs text-muted-foreground">
              <p className="font-medium">Origin</p>
              <ul className="space-y-0.5">
                {memory.origins.map(({ key: originKey, text }) => (
                  <li key={originKey} data-find="" data-answer="" className="wrap-anywhere">
                    {text}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </article>
      ))}
      {parsed.missingNote !== undefined && (
        <p data-find="" data-answer="" className="text-2xs text-muted-foreground">
          {parsed.missingNote}
        </p>
      )}
    </div>
  );
}

const SAVED_LINE = /^(Saved|Changed|Merged away|Deleted): \[([^\]]+)\] (.+?)(?:, id [^,]+, version (\d+))?$/;

function MemorySaveView({ call, answer, isError, isCleaned, wraps }: CallViewProps) {
  if (isCleaned) {
    return null;
  }
  if (isError) {
    return <ErrorLine text={answer} />;
  }
  const trimmedAnswer = answer.trim();
  const matched = trimmedAnswer === "" ? null : SAVED_LINE.exec(trimmedAnswer);
  const givenName = textIn(call, "name");
  const returnedName = matched?.[3];
  const shownName = givenName === undefined ? returnedName : undefined;
  const description = textIn(call, "description");
  const body = textIn(call, "body");
  const type = typeLabel(textIn(call, "type"));
  const scope = matched?.[2] ?? textIn(call, "scope");
  const action = matched?.[1];
  const version = matched?.[4];
  const origin = textIn(call, "origin");
  const unmatchedAnswer = matched === null && trimmedAnswer !== "" ? answer : undefined;

  if (matched === null && description === undefined && body === undefined) {
    return trimmedAnswer === "" ? null : <RawFallback text={answer} />;
  }
  return (
    <div className="my-1 space-y-1.5">
      <article className="max-h-96 overflow-auto overscroll-y-contain rounded-md border border-border/70 bg-muted/45 text-xs select-text">
        {(action !== undefined ||
          shownName !== undefined ||
          type !== undefined ||
          scope !== undefined ||
          description !== undefined) && (
          <header className="space-y-1 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {action !== undefined && (
                <Badge data-find="" data-answer="" variant="secondary" size="sm" className="h-auto py-0 sm:h-auto">
                  {action}
                </Badge>
              )}
              {shownName !== undefined && (
                <span data-find="" data-answer="" className="font-mono font-medium wrap-anywhere text-foreground">
                  {shownName}
                </span>
              )}
              {type !== undefined && (
                <Badge data-find="" variant="secondary" size="sm" className="h-auto py-0 sm:h-auto">
                  {type}
                </Badge>
              )}
              {scope !== undefined && (
                <Badge
                  data-find=""
                  data-answer=""
                  variant="outline"
                  size="sm"
                  className="h-auto max-w-full py-0 wrap-anywhere whitespace-normal sm:h-auto"
                >
                  {scope}
                </Badge>
              )}
              {version !== undefined && (
                <span className="font-mono text-2xs text-faint-foreground tabular-nums">v{version}</span>
              )}
            </div>
            {description !== undefined && (
              <p data-find="" className="wrap-anywhere text-muted-foreground">
                {showHidden(description)}
              </p>
            )}
          </header>
        )}
        {body !== undefined && body.trim() !== "" && (
          <div className="border-t border-border/60 px-3 py-2">
            <Markdown text={body} lineBreaks wraps={wraps} className="text-xs" />
          </div>
        )}
        {origin !== undefined && origin.trim() !== "" && (
          <p
            data-find=""
            className="border-t border-border/60 px-3 py-1.5 text-2xs wrap-anywhere text-muted-foreground"
          >
            Origin: {showHidden(origin)}
          </p>
        )}
      </article>
      {unmatchedAnswer !== undefined && <RawFallback text={unmatchedAnswer} />}
    </div>
  );
}

/** Structured timeline views for memory tools. */
export const MEMORY_CALL_VIEWS: Readonly<Record<string, ComponentType<CallViewProps>>> = {
  memory_search: MemorySearchView,
  memory_get: MemoryGetView,
  memory_save: MemorySaveView,
};
