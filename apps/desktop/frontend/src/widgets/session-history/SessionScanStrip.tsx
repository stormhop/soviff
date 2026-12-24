import { currentLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useState } from "react";
import { Check, ChevronDown, LoaderCircle } from "lucide-react";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { Progress } from "../../shared/ui/progress";
import { timeAgo } from "./SessionHistoryRow";

export type ScanStatus = {
  startedAt: string;
  settledAt: string;
  agents: { agent: string; files: number; read: number }[];
};

const labels: Record<string, string> = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
const count = (value: number) => value.toLocaleString(currentLanguage());

export function SessionScanStrip({ status, active }: { status?: ScanStatus; active: boolean }) {
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), active ? 1_000 : 30_000);
    return () => window.clearInterval(timer);
  }, [active]);
  const settled = status && typeof status.settledAt === "string" && !status.settledAt.startsWith("0001");
  if (!settled && !active) return null;
  const agents = Array.isArray(status?.agents) ? status.agents : [];
  const files = agents.reduce((sum, agent) => sum + agent.files, 0);
  return (
    <div className={"shrink-0 border-b border-sidebar-border" + (open ? " bg-sidebar-accent/35" : "")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex h-8 w-full cursor-pointer items-center gap-1.5 pl-3 pr-2 text-left text-2xs text-muted-foreground tabular-nums outline-none hover:bg-sidebar-accent/50 focus-visible:ring-[2px] focus-visible:ring-sidebar-ring/30"
      >
        {active ? (
          <LoaderCircle className="size-3 shrink-0 animate-spin" />
        ) : (
          <Check className="size-3 shrink-0" />
        )}
        <span className="min-w-0 truncate">
          {active ? (
            <>{msg("Scanning ")}<span className="font-medium text-foreground">{count(files)}{msg(" files")}</span>
            </>
          ) : (
            msg("History refreshed")
          )}
        </span>
        <span className="ml-auto shrink-0">{settled && !active ? timeAgo(status!.settledAt) : ""}</span>
        <ChevronDown className={"size-3 shrink-0 transition-transform" + (open ? " rotate-180" : "")} />
      </button>
      {open && status && (
        <div role="list" className="py-1">
          {agents.map((agent) => {
            const complete = agent.files > 0 && agent.read === agent.files && !active;
            return (
              <div key={agent.agent} role="listitem" className="px-3 py-1.5 text-xs">
                <div className="flex h-5 items-center gap-2">
                  <AgentIcon agent={agent.agent} />
                  <span className="min-w-0 truncate text-foreground">{labels[agent.agent] ?? agent.agent}</span>
                  <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">
                    {agent.files > 0
                      ? count(agent.read) + " / " + count(agent.files)
                      : count(agent.files) + (agent.files === 1 ? msg(" file") : msg(" files"))}
                  </span>
                  <span className="flex size-3.5 shrink-0 items-center justify-center">
                    {complete ? (
                      <Check className="size-3.5 text-status-success" />
                    ) : active ? (
                      <LoaderCircle className="size-3.5 animate-spin text-muted-foreground" />
                    ) : null}
                  </span>
                </div>
                <div className="mt-1 h-1 pl-5.5">
                  {agent.files > 0 && (
                    <Progress
                      value={(agent.read / agent.files) * 100}
                      aria-label={(labels[agent.agent] ?? agent.agent) + ": " + agent.read + msg(" of ") + agent.files + msg(" history candidates checked")}
                      className="h-1"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
