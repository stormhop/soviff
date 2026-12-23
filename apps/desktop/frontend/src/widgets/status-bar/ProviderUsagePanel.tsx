import { msg } from "../../shared/i18n/use-translate";
import { QuotaWindows } from "./QuotaWindows";
import { ArrowDownUp, Power } from "lucide-react";
import type { ReactNode } from "react";
import { accountLabel, creditsLabel, type UsageData } from "../../shared/api/provider-usage";
import { AgentIcon } from "../../shared/ui/agent-icon";
import {
  DropdownMenuItem,
  DropdownMenuSubContent,
} from "../../shared/ui/dropdown-menu";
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

export function updatedAgo(timestamp: number, now: number) {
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
  failure,
  now,
  remaining,
  onToggle,
  onDisable,
  quotaFooter,
  children,
}: {
  id: string;
  name: string;
  data: UsageData;
  message: string;
  failure: string;
  now: number;
  remaining: boolean;
  onToggle: () => void;
  onDisable: () => void;
  quotaFooter?: ReactNode;
  children: ReactNode;
}) {
  const windows = data.windows ?? [];
  const updated = data.updatedAt ? updatedAgo(data.updatedAt, now) : null;
  const codex = id === "codex";
  const account = data.accounts?.find((entry) => entry.id === data.account);
  const credits = creditsLabel(data.credits);
  const toggle = <UsageDisplayToggle remaining={remaining} onToggle={onToggle} />;
  const windowsContent = (
    <>
      {failure && (
        <div role="status" className="quota-failure">
          <strong>{msg("Could not update")}</strong>
          <p>{failure}</p>
        </div>
      )}
      {(windows.length > 0 || (!failure && !credits)) && (
        <QuotaWindows id={id} windows={windows} remaining={remaining} now={now} updatedAt={data.updatedAt} message={message} />
      )}
      {credits && <div className="text-muted-foreground">{credits}</div>}
    </>
  );
  return (
    <DropdownMenuSubContent
      aria-label={name + msg(" usage details")}
      variant="picker"
      className="w-[440px] [--menu-max-width:440px] border-border"
    >
      <div className="space-y-3 p-3.5 text-xs">
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-ui font-medium">
              <AgentIcon agent={id} className="size-3.5" />
              {name}
            </span>
            {codex ? <span className="text-muted-foreground">{updated}</span> : toggle}
          </div>
          {!codex && updated && <div className="text-muted-foreground/80">{updated}</div>}
        </div>
        {codex ? (
          <div className="space-y-3 rounded-xl bg-muted/50 p-2.5 dark:bg-background">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-sm font-medium">
                {account ? accountLabel(account, data.accounts) : msg("System default")}
              </span>
              {toggle}
            </div>
            {windowsContent}
            {quotaFooter}
          </div>
        ) : (
          <>
            <div className="border-t border-border/70" />
            {windowsContent}
          </>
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
