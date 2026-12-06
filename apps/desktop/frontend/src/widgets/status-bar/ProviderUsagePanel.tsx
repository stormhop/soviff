import { msg } from "../../shared/i18n/use-translate";
import { UsageMeter } from "./UsageMeter";
import { ArrowDownUp, Power } from "lucide-react";
import type { ReactNode } from "react";
import type { UsageData } from "../../shared/api/provider-usage";
import { AgentIcon } from "../../shared/ui/agent-icon";
import {
  DropdownMenuItem,
  DropdownMenuSubContent,
} from "../../shared/ui/dropdown-menu";
import {
  quotaGroups,
  quotaPercent,
  quotaPeriod,
  resetTime,
} from "./usage-format";

export function UsageDisplayToggle({
  remaining,
  onToggle,
}: {
  remaining: boolean;
  onToggle: () => void;
}) {
  return (
    <DropdownMenuItem
      className="ml-auto h-6 gap-2 text-xs text-muted-foreground"
      aria-label={msg("Switch quota display")}
      onSelect={(event) => {
        event.preventDefault();
        onToggle();
      }}
    >
      {remaining ? msg("Remaining") : msg("Used")}
      <ArrowDownUp className="size-3" />
    </DropdownMenuItem>
  );
}

function updatedAgo(timestamp: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60000));
  if (!minutes) return msg("Updated just now");
  if (minutes < 60) return msg("Updated {{count}}m ago", { count: minutes });
  if (minutes < 1440) return msg("Updated {{count}}h ago", { count: Math.floor(minutes / 60) });
  return msg("Updated {{count}}d ago", { count: Math.floor(minutes / 1440) });
}

export function ProviderUsagePanel({
  id,
  name,
  data,
  message,
  now,
  remaining,
  onToggle,
  onDisable,
  children,
}: {
  id: string;
  name: string;
  data: UsageData;
  message: string;
  now: number;
  remaining: boolean;
  onToggle: () => void;
  onDisable: () => void;
  children: ReactNode;
}) {
  const windows = data.windows ?? [];
  const groups =
    id === "antigravity"
      ? quotaGroups(windows)
      : [{ group: "", label: "", windows }];
  return (
    <DropdownMenuSubContent
      aria-label={name + msg(" usage details")}
      variant="picker"
      scrollable
      collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
      className="w-[440px] max-w-[calc(100vw-1rem)] border-border"
    >
      <div className="space-y-3 p-3.5 text-xs">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium">
              <AgentIcon agent={id} className="size-3.5" />
              {name}
            </span>
            <UsageDisplayToggle remaining={remaining} onToggle={onToggle} />
          </div>
          {data.updatedAt ? (
            <div className="text-muted-foreground/80">
              {updatedAgo(data.updatedAt, now)}
            </div>
          ) : null}
        </div>
        <div className="border-t border-border/70" />
        {groups.flatMap(({ group, label, windows: buckets }) =>
          buckets.map((w, index) => {
            const period = quotaPeriod(w);
            const title = label
              ? [label, period].filter(Boolean).join(" · ")
              : w.label || period || msg("Usage");
            const reset = resetTime(w.resetsAt, now);
            const value = quotaPercent(w, remaining);
            return (
              <div key={group + ":" + index} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0">
                    <strong className="font-semibold">{title}</strong>
                    {reset && (
                      <span className="text-muted-foreground">
                        {" "}
                        ·{" "}
                        {reset === "now" ? msg("Resets now") : msg("Resets in ") + reset}
                      </span>
                    )}
                  </span>
                  <strong className="font-semibold tabular-nums">
                    {value}%
                  </strong>
                </div>
                <UsageMeter
                  value={value}
                  usedPercent={w.usedPercent}
                  label={title}
                  className="h-[6px] w-full"
                />
              </div>
            );
          }),
        )}
        {!windows.length && (
          <div className="text-muted-foreground">{message}</div>
        )}
      </div>
      {id === "antigravity" && (
        <div className="border-t border-border px-3.5 py-2.5 text-xs text-muted-foreground">{msg("Unofficial usage tracking. Enabled at your discretion.")}</div>
      )}
      <div className="border-t border-border p-1.5">
        <DropdownMenuItem onSelect={onDisable}>
          <Power className="size-3.5" />{msg("Disable usage")}</DropdownMenuItem>
        {children}
      </div>
    </DropdownMenuSubContent>
  );
}
