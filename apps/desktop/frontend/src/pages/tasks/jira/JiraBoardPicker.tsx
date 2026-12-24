import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { jiraApi } from "./api";

export type JiraBoardChoice = { id: number; name: string };

export function JiraBoardPicker({ siteId, board, choosing, onSelect }: {
  siteId: string;
  board: JiraBoardChoice | null;
  choosing: boolean;
  onSelect: (board: JiraBoardChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const boards = useQuery({
    queryKey: ["jira-boards", siteId, settled],
    enabled: open,
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => jiraApi.boards(siteId, settled, signal),
    placeholderData: (previous, old) => (old?.queryKey[1] === siteId ? previous : undefined),
  });
  const choose = (next: JiraBoardChoice) => {
    onSelect(next);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="toolbar" className="min-w-0 max-w-60 shrink" aria-label={msg("Jira board")}>
          <span className="truncate">{board?.id ? board.name : choosing ? msg("Choose your Jira board") : msg("Without a board")}</span>
          <ChevronsUpDown className="size-3 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <Input surface="embedded" className="text-xs" autoFocus value={query} placeholder={msg("Search boards")} aria-label={msg("Search boards")} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <div className="scrollbar-sleek max-h-70 overflow-y-auto p-1 pr-4" data-stale={boards.isPlaceholderData || undefined}>
          {(boards.data ?? []).map((item) => (
            <button key={item.id} type="button" className="jira-row" onClick={() => choose({ id: item.id, name: item.name })}>
              <span className="truncate">{item.name}</span><span className="flex-1" />{item.id === board?.id && <Check className="size-3.5" />}
            </button>
          ))}
          {!boards.data?.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">{boards.error ? msg("Boards are unavailable") : boards.isFetching ? msg("Loading…") : msg("No boards found")}</p>}
          <button type="button" className="jira-row" onClick={() => choose({ id: 0, name: "" })}>
            {msg("Without a board: by status")}<span className="flex-1" />{board?.id === 0 && <Check className="size-3.5" />}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
