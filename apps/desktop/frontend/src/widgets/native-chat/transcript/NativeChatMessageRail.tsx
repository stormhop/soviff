import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { NativeChatRailMessagePanel } from "./NativeChatRailMessagePanel";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { selectNativeChatRailTicks } from "./lib/rail-ticks";
import type { ChatRow } from "./lib/chat-rows";

export const NativeChatMessageRail = memo(function NativeChatMessageRail({ rows, prompts, activeSlot, onSelect }: {
  rows: ChatRow[];
  prompts: number[];
  activeSlot?: number;
  onSelect: (index: number) => void;
}) {
  useLanguage();
  const [focusId, setFocusId] = useState<string | null>(null);
  const items = useMemo(() => prompts.map((slot, index) => ({ id: rows[slot].key, slot, index })), [prompts, rows]);
  const activePromptId = useMemo(() => {
    if (activeSlot === undefined) return items[items.length - 1]?.id || null;
    let best = items[0]?.id || null;
    for (const item of items) {
      if (item.slot <= activeSlot) best = item.id;
      else break;
    }
    return best;
  }, [items, activeSlot]);
  const ticks = useMemo(() => selectNativeChatRailTicks({items, keepIds: [focusId, activePromptId]}), [items, focusId, activePromptId]);
  const rail = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<"hover" | "keyboard" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const requested = useRef(false);
  useLayoutEffect(() => {
    if (requested.current && focusId) {
      rail.current?.querySelector<HTMLButtonElement>('[data-tick="' + CSS.escape(focusId) + '"]')?.focus();
      requested.current = false;
    }
  }, [focusId]);
  return <div className="contents"
    onPointerLeave={() => { if (panel === "hover") { clearTimeout(timer.current); timer.current = setTimeout(() => setPanel(null), 200); } else clearTimeout(timer.current); }}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setPanel(null); }}>
    <div ref={rail} onPointerEnter={() => {
      if (items.length > 20) { clearTimeout(timer.current); timer.current = setTimeout(() => setPanel("hover"), 350); }
    }} role="toolbar" aria-label={msg("Your messages")} aria-orientation="vertical" data-native-chat-rail
    className="group/rail absolute top-1/2 right-2.5 z-10 flex w-6 -translate-y-1/2 flex-col">
    {ticks.map(({id, slot, index}) => {
      const isActive = id === activePromptId;
      const replyRow = rows.slice(slot + 1).find((r) => r.kind === "assistant");
      return <Tooltip key={id}>
      <TooltipTrigger asChild>
        <button type="button" aria-label={msg("Prompt {{v0}}", { v0: index + 1 })} data-tick={id}
          tabIndex={id === (focusId || ticks[0]?.id) ? 0 : -1}
          onFocus={() => setFocusId(id)}
          onKeyDown={e => {
            if (e.altKey && e.key === "ArrowDown" && items.length > 20) {
              e.preventDefault();
              clearTimeout(timer.current);
              setPanel("keyboard");
              return;
            }
            const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: items.length - 1 }[e.key];
            if (next === undefined) return;
            e.preventDefault();
            if (items[next]) {
              requested.current = true;
              setFocusId(items[next].id);
            }
          }}
          onClick={() => { clearTimeout(timer.current); setPanel(null); onSelect(slot); }}
          className="flex w-full shrink-0 cursor-pointer items-center justify-center rounded-sm py-[4.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span aria-hidden className={`h-[2px] rounded-full transition-[width,background-color] ${isActive ? "w-4 bg-chat-foreground" : "w-2 bg-chat-foreground-faint/40 group-hover/rail:w-3 hover:bg-chat-foreground"}`}/>
        </button>
      </TooltipTrigger>
      <TooltipContent side="left" className="max-w-72 space-y-1">
        <div className="line-clamp-2 font-medium">{rows[slot].text}</div>
        {replyRow?.text && <div className="line-clamp-3 text-[11px] opacity-75">{replyRow.text}</div>}
      </TooltipContent>
    </Tooltip>;})}
    </div>
    {panel && <div className="contents" onPointerEnter={() => clearTimeout(timer.current)}><NativeChatRailMessagePanel focus={panel === "keyboard"} rows={rows} prompts={prompts}
      onSelect={slot => { onSelect(slot); setPanel(null); }}
      onClose={() => { setPanel(null); rail.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus(); }} /></div>}
  </div>;
});
