import { msg } from "../../../shared/i18n/use-translate";
import { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Search } from "lucide-react";
import { MENU_SURFACE_CLASS } from "../../../shared/ui/menu-surface";
import type { ChatRow } from "./lib/chat-rows";

export function NativeChatRailMessagePanel({rows, prompts, onSelect, onClose, focus}: {
  rows: ChatRow[];
  prompts: number[];
  focus: boolean;
  onSelect: (slot: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => prompts.map((slot, i) => ({ slot, number: i + 1 }))
    .filter(({slot}) => rows[slot].text.toLowerCase().includes(query.trim().toLowerCase())), [rows, prompts, query]);
  const list = useVirtualizer({count: filtered.length, getScrollElement: () => scroll.current,
    getItemKey: i => rows[filtered[i].slot].key, estimateSize: () => 28, overscan: 6});
  return <div className={MENU_SURFACE_CLASS + " absolute top-1/2 right-[44px] z-20 flex max-h-[60%] w-[300px] -translate-y-1/2 flex-col rounded-[10px] p-0"}
    onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <div className="relative m-2 mb-0 flex shrink-0 items-center gap-2">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2 text-muted-foreground" />
      <input autoFocus={focus} aria-label={msg("Filter messages")} placeholder={msg("Filter messages…")} value={query} className="h-7 min-w-0 flex-1 rounded border pl-7 text-xs"
        onChange={e => { setQuery(e.target.value); setHighlight(0); if (scroll.current) scroll.current.scrollTop = 0; }}
        onKeyDown={e => {
          if (e.key === "Enter" && filtered[highlight]) { e.preventDefault(); onSelect(filtered[highlight].slot); }
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          const next = Math.max(0, Math.min(filtered.length - 1, highlight + (e.key === "ArrowDown" ? 1 : -1)));
          setHighlight(next);
          list.scrollToIndex(next);
        }} />
    </div>
    <div ref={scroll} role="listbox" aria-label={msg("Your messages")} className="scrollbar-sleek relative min-h-0 overflow-y-auto overscroll-x-contain px-2">
      {!filtered.length && <p className="p-2 text-xs text-muted-foreground">{msg("No matching messages")}</p>}
      <div className="relative w-full" style={{height: list.getTotalSize()}}>
        {list.getVirtualItems().map(item => {
          const result = filtered[item.index];
          return <button key={item.key} type="button" role="option" aria-selected={highlight === item.index}
            onClick={() => onSelect(result.slot)} style={{transform: `translateY(${item.start}px)`}}
            className="absolute top-0 left-0 flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground hover:bg-accent aria-selected:bg-accent">
            <span className="min-w-6 text-right tabular-nums opacity-70">{result.number}</span>
            <span className="min-w-0 flex-1 truncate">{rows[result.slot].text}</span>
          </button>;
        })}
      </div>
    </div>
  </div>;
}
