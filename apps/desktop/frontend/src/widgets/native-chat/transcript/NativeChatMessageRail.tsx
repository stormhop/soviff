import { NativeChatRailMessagePanel } from "./NativeChatRailMessagePanel";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { selectNativeChatRailTicks } from "./lib/rail-ticks";
import type { ChatRow } from "./lib/chat-rows";

export const NativeChatMessageRail = memo(function NativeChatMessageRail({ rows, prompts, onSelect }: {
  rows: ChatRow[];
  prompts: number[];
  onSelect: (index: number) => void;
}) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const items = useMemo(() => prompts.map((slot, index) => ({ id: rows[slot].key, slot, index })), [prompts, rows]);
  const ticks = useMemo(() => selectNativeChatRailTicks({items, keepIds: [focusId]}), [items, focusId]);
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
    }} role="toolbar" aria-label="Your messages" aria-orientation="vertical" data-native-chat-rail
    className="group/rail absolute top-1/2 right-2.5 z-10 flex w-6 -translate-y-1/2 flex-col">
    {ticks.map(({id, slot, index}) => <Tooltip key={id}>
      <TooltipTrigger asChild>
        <button type="button" aria-label={`Prompt ${index + 1}`} data-tick={id}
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
          <span aria-hidden className="h-[2px] w-2 rounded-full bg-chat-foreground-faint/40 transition-[width,background-color] group-hover/rail:w-3 hover:bg-chat-foreground"/>
        </button>
      </TooltipTrigger>
      <TooltipContent side="left" className="line-clamp-2 max-w-72">{rows[slot].text}</TooltipContent>
    </Tooltip>)}
    </div>
    {panel && <div className="contents" onPointerEnter={() => clearTimeout(timer.current)}><NativeChatRailMessagePanel focus={panel === "keyboard"} rows={rows} prompts={prompts}
      onSelect={slot => { onSelect(slot); setPanel(null); }}
      onClose={() => { setPanel(null); rail.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus(); }} /></div>}
  </div>;
});
