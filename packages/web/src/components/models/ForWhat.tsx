import type { SpeechChoice } from "@loft/client/choosing/useSpeechChoice";
import { keyOfChosen } from "@loft/client/models/choicesOfOne";
import type { Chosen } from "@loft/domain/Profile";
import { MakerMark } from "@loft/ui/MakerMark";
import { SearchLine, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Tabs } from "@loft/ui/tabs";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { CheckIcon, SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { SheetRow, SheetSearch } from "#/components/phone/ModelSheet.tsx";

import { ModelSearch, ROW } from "./catalog.tsx";

const LABEL = "What the model is for";
const FOR = [
  { id: "chat", name: "Chat" },
  { id: "speech", name: "Transcribe" },
] as const;

interface ForWhatProps {
  readonly speech: SpeechChoice;
  readonly onClose: () => void;
  /** What there is to choose for the thread. */
  readonly children: ReactNode;
}

/** Models for the thread, and beside them those that write down what is said in it. */
export function ForWhat({ speech, onClose, children }: ForWhatProps) {
  const isPhone = useIsPhone();
  const [shown, setShown] = useState<(typeof FOR)[number]["id"]>(speech.isAsked ? "speech" : "chat");
  const isChat = shown === "chat";
  const pick = (chosen: Chosen) => {
    speech.choose(chosen);
    onClose();
  };
  if (isPhone) {
    return (
      <Tabs
        label={LABEL}
        options={FOR}
        value={shown}
        className="mb-1.5 px-2"
        tabClassName="h-11 py-0 text-base"
        onChange={setShown}
      >
        {isChat ? children : <SpeechSheet speech={speech} onPick={pick} />}
      </Tabs>
    );
  }
  return (
    <div className="flex max-h-(--available-height) flex-col overflow-hidden rounded-[inherit]">
      <Tabs label={LABEL} options={FOR} value={shown} className="px-1" tabClassName="h-8 py-0" onChange={setShown}>
        <div className="relative flex min-h-0 flex-col">
          {/* It stays under the other one, which is as large as it then. Anew, its search has the focus again. */}
          <div key={shown} inert={!isChat} className={cn("flex min-h-0 flex-col", !isChat && "invisible")}>
            {children}
          </div>
          {!isChat && (
            <div className="absolute inset-0 flex">
              <SpeechList speech={speech} onPick={pick} />
            </div>
          )}
        </div>
      </Tabs>
    </div>
  );
}

interface SpeechListProps {
  readonly speech: SpeechChoice;
  readonly onPick: (chosen: Chosen) => void;
}

/** Those that have all the words that are searched, profiles first. */
function useSpeechRows({ offers: { models, orders }, chosen, order }: SpeechChoice) {
  const isPhone = useIsPhone();
  const [query, setQuery] = useState("");
  const words = SearchWords.of(query);
  const now = chosen ?? order[0]?.id;
  const size = isPhone ? "size-5 shrink-0" : "size-4 shrink-0";
  const rows = [
    ...orders.map(({ id, name, models: its }) => ({
      value: { profile: id },
      name,
      about: its.flatMap((one) => models.find((model) => model.id === one)?.name ?? []).join(", then "),
      mark: <SlidersHorizontalIcon aria-hidden className={cn(size, "text-muted-foreground")} />,
    })),
    ...models.map(({ id, name, provider, vendor }) => ({
      value: id,
      name,
      about: provider,
      mark: <MakerMark vendor={vendor} className={size} />,
    })),
  ].map((row) => {
    const key = keyOfChosen(row.value);
    return Object.assign(row, { key, isChosen: now !== undefined && key === keyOfChosen(now) });
  });
  return {
    query,
    setQuery,
    rows: rows.filter(({ name, about }) => SearchWords.areIn(`${name} ${about}`, words)),
  };
}

function SpeechList({ speech, onPick }: SpeechListProps) {
  const { query, setQuery, rows } = useSpeechRows(speech);
  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col bg-muted/40">
        <SearchList items={rows.map(({ key }) => key)} words={query} onWords={setQuery}>
          <ModelSearch isFocused />
          <SearchRows aria-label="Models that write down speech" className="min-h-0 flex-1 overflow-y-auto p-1">
            {rows.map(({ key, value, name, about, mark, isChosen }) => (
              <SearchRow key={key} value={key} aria-selected={isChosen} className={ROW} onClick={() => onPick(value)}>
                {mark}
                <span className="min-w-0 truncate">{name}</span>
                {isChosen && <CheckIcon aria-hidden className="size-3.5 shrink-0" />}
                <span className="ms-auto min-w-0 truncate text-xs text-faint-foreground">{about}</span>
              </SearchRow>
            ))}
            {rows.length === 0 && <SearchLine>No results</SearchLine>}
          </SearchRows>
        </SearchList>
      </div>
    </div>
  );
}

function SpeechSheet({ speech, onPick }: SpeechListProps) {
  const { query, setQuery, rows } = useSpeechRows(speech);
  const [isFinding, setIsFinding] = useState(false);
  return (
    <>
      <ul
        aria-label="Models that write down speech"
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-1.5 pb-4",
          query !== "" && "flex flex-col-reverse pb-0",
        )}
      >
        {rows.map(({ key, value, name, about, mark, isChosen }) => (
          <SheetRow key={key} mark={mark} name={name} about={about} isChosen={isChosen} onPick={() => onPick(value)} />
        ))}
        {rows.length === 0 && <li className="p-4 text-center text-muted-foreground">No results</li>}
      </ul>
      <SheetSearch query={query} onQuery={setQuery} isFinding={isFinding} onFinding={setIsFinding} />
    </>
  );
}
