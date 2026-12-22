import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { ISearchOptions, SearchAddon } from "@xterm/addon-search";
import { CaseSensitive, ChevronDown, ChevronUp, Regex, X, type LucideIcon } from "lucide-react";
import { useComposedRefs } from "radix-ui/internal";
import { msg } from "../../shared/i18n/use-translate";
import { ImeInput } from "../../shared/lib/ime";
import { Button } from "../../shared/ui/button";

const QUERY_LIMIT = 2048;
const decorations: ISearchOptions["decorations"] = {
  matchBackground: "#4d4319",
  matchOverviewRuler: "#e0b000",
  activeMatchBackground: "#b8620a",
  activeMatchColorOverviewRuler: "#ff9a2e",
};

export default function TerminalSearch({ isOpen, onClose, searchAddon, inputRef }: {
  isOpen: boolean;
  onClose: () => void;
  searchAddon: SearchAddon | null;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const [query, setQuery] = useState("");
  const [flags, setFlags] = useState({ caseSensitive: false, regex: false });
  const [found, setFound] = useState({ resultIndex: -1, resultCount: 0 });
  const field = useRef<HTMLInputElement>(null);
  const term = isOpen && new Blob([query]).size <= QUERY_LIMIT ? query : "";

  const find = useCallback((direction: "findNext" | "findPrevious", incremental = false) => {
    if (!searchAddon || !term) return;
    try {
      searchAddon[direction](term, { ...flags, incremental, decorations });
    } catch (error) {
      if (!String(error).includes("positive integers")) throw error;
    }
  }, [searchAddon, term, flags]);

  useEffect(() => {
    const results = searchAddon?.onDidChangeResults(setFound);
    return () => results?.dispose();
  }, [searchAddon]);
  useEffect(() => {
    if (term) find("findNext", true);
    return () => {
      searchAddon?.clearDecorations();
      searchAddon?.clearActiveDecoration();
    };
  }, [term, find, searchAddon]);
  useEffect(() => { if (isOpen) field.current?.select(); }, [isOpen]);
  const ref = useComposedRefs(inputRef, field);
  if (!isOpen) return null;

  const { resultIndex, resultCount } = found;
  const status = !term ? "0/0" : !resultCount ? msg("No results") : resultIndex < 0 ? `${resultCount}+` : `${resultIndex + 1}/${resultCount}`;
  const keys = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Escape") onClose();
    if (event.key === "Enter") find(event.shiftKey ? "findPrevious" : "findNext");
  };
  const action = (label: string, Icon: LucideIcon, onClick: () => void, pressed?: boolean) => (
    <Button type="button" size="icon-xs" variant={pressed ? "secondary" : "ghost"} aria-label={msg(label)} aria-pressed={pressed} onClick={onClick}>
      <Icon className="size-3.5" />
    </Button>
  );
  return (
    <div
      role="search"
      data-terminal-search-root
      className="absolute top-2 right-2 z-50 flex w-[340px] max-w-[calc(100%-16px)] items-center gap-0.5 rounded-lg border border-border bg-popover px-2 py-1 text-popover-foreground shadow-floating"
      onKeyDown={keys}
    >
      <ImeInput
        ref={ref}
        autoFocus
        aria-label={msg("Search terminal")}
        placeholder={msg("Search...")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
      />
      <output className="px-1.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">{status}</output>
      {action("Case sensitive", CaseSensitive, () => setFlags({ ...flags, caseSensitive: !flags.caseSensitive }), flags.caseSensitive)}
      {action("Regex", Regex, () => setFlags({ ...flags, regex: !flags.regex }), flags.regex)}
      {action("Previous match", ChevronUp, () => find("findPrevious"))}
      {action("Next match", ChevronDown, () => find("findNext"))}
      {action("Close", X, onClose)}
    </div>
  );
}
