import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Usage } from "../../../entities/session/model/types";
import { msg } from "../../../shared/i18n/use-translate";
import { cn } from "../../../shared/lib/utils";
import { Button } from "../../../shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { Progress } from "../../../shared/ui/progress";
import { shortTokens } from "./model/context-usage";

export function NativeChatContextUsageRing({ usage, onCompact }: { usage: Usage; onCompact?: () => unknown }) {
  const { contextTokens = 0, contextWindow = 0 } = usage;
  const percent = contextWindow ? Math.min(100, Math.round((contextTokens / contextWindow) * 100)) : 0;
  const total = `${shortTokens(contextTokens)}/${shortTokens(contextWindow)}`;
  const label = msg("Context {{used}} of {{window}} tokens, {{percent}}% used", {
    used: shortTokens(contextTokens),
    window: shortTokens(contextWindow),
    percent,
  });
  const [open, setOpen] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hover.current), []);
  const change = (next: boolean) => {
    clearTimeout(hover.current);
    setOpen(next);
  };
  const hoverTo = (next: boolean) => ({ pointerType }: PointerEvent) => {
    clearTimeout(hover.current);
    if (pointerType === "mouse") hover.current = setTimeout(setOpen, next ? 150 : 100, next);
  };
  const details: [string, string][] = [
    ["Input", usage.inputTokens], ["Output", usage.outputTokens], ["Cached", usage.cachedTokens],
  ].flatMap(([name, count]) => (count ? [[name, shortTokens(Number(count))] as [string, string]] : []));
  if (usage.costKnown && typeof usage.costUSD === "number") details.push(["Cost", `$${usage.costUSD.toFixed(4)}`]);

  async function compact() {
    setCompacting(true);
    try {
      await onCompact?.();
      change(false);
    } finally {
      setCompacting(false);
    }
  }

  return (
    <div className="flex" onPointerEnter={hoverTo(true)} onPointerLeave={hoverTo(false)} onContextMenu={() => change(false)} onKeyDown={() => clearTimeout(hover.current)}>
      <Popover open={open} onOpenChange={change}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={label}
            data-native-chat-context-usage={percent}
            className={cn(
              "flex h-7 min-w-7 items-center justify-center gap-1 rounded-md px-1.5 text-2xs text-muted-foreground tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11",
              percent >= 90 && "text-destructive",
            )}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.preventDefault();
              change(true);
            }}
          >
            <svg viewBox="0 0 18 18" width={16} height={16} aria-hidden fill="none" stroke="currentColor" strokeWidth={2.2}>
              <circle cx={9} cy={9} r={7.5} opacity={0.25} />
              <circle cx={9} cy={9} r={7.5} pathLength={100} strokeDasharray={`${percent} 100`} transform="rotate(-90 9 9)" />
            </svg>
            <span><span className="native-chat-context-label">{msg("Context")} </span>{percent}%</span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="end"
          sideOffset={8}
          aria-label={label}
          className="grid w-72 gap-3 p-4 text-xs"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <div className="flex justify-between text-sm">
            <strong className="font-medium">{msg("Context")}</strong>
            <span className="text-muted-foreground tabular-nums">{total}</span>
          </div>
          <Progress value={percent} aria-label={label} className="h-1.5" />
          <dl className="grid grid-cols-[1fr_auto] gap-y-1">
            {details.map(([name, value]) => (
              <div key={name} className="contents">
                <dt>{msg(name)}</dt>
                <dd className="text-muted-foreground tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {onCompact && (
            <Button variant="outline" size="xs" disabled={compacting} onClick={compact}>
              {compacting ? msg("Compacting…") : msg("Compact context")}
            </Button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
