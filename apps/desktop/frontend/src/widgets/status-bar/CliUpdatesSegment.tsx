import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { providerDisplayName } from "../../entities/provider/model/types";
import { useState } from "react";
import { Copy, Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { Button } from "../../shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";

export type CliUpdate = {
  agent: string;
  kind: string;
  name: string;
  installed: string;
  latest: string;
  runnable: boolean;
  command: string;
};

type RunState = { phase: "running" } | { phase: "failed"; error: string };

function UpdateRow({ row, state, onUpdate }: { row: CliUpdate; state?: RunState; onUpdate: (row: CliUpdate) => void }) {
  return (
    <div className="flex h-9 items-center gap-2 rounded-md ps-2 pe-1">
      <AgentIcon agent={row.kind} className="size-3.5 shrink-0" />
      <span className="truncate text-[13px]">{row.name}</span>
      <span className="ms-auto flex shrink-0 items-center gap-1.5">
        {state?.phase === "running" ? (
          <>
            <span className="text-2xs text-muted-foreground">Updating…</span>
            <Loader2 className="size-3 animate-spin text-muted-foreground motion-reduce:animate-none" />
          </>
        ) : state?.phase === "failed" ? (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0} className="text-2xs text-destructive">
                  Failed
                </span>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs break-words">
                {state.error}
              </TooltipContent>
            </Tooltip>
            <Button type="button" variant="outline" size="xs" aria-label={"Try again, " + row.name} onClick={() => onUpdate(row)}>
              Try again
            </Button>
          </>
        ) : (
          <>
            <span dir="ltr" className="text-2xs text-muted-foreground tabular-nums">
              {row.installed} → {row.latest}
            </span>
            {row.runnable ? (
              <Button type="button" variant="outline" size="xs" aria-label={"Update, " + row.name} onClick={() => onUpdate(row)}>
                Update
              </Button>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    aria-label={"Copy, " + row.name}
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(row.command)
                        .then(() => toast.success("Command copied"))
                        .catch(() => toast.error("Could not copy the command"))
                    }
                  >
                    <Copy />
                    Copy
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{row.command}</TooltipContent>
              </Tooltip>
            )}
          </>
        )}
      </span>
    </div>
  );
}

export function CliUpdatesSegment() {
  const qc = useQueryClient();
  const [runs, setRuns] = useState<Record<string, RunState>>({});
  const enabled = useSettingsStore(s => s.loaded && s.settings.checkAgentCliUpdates);
  const q = useQuery({
    enabled,
    queryKey: ["cli-updates"],
    queryFn: ({ signal }) => api<CliUpdate[]>("agent/cli-updates", {}, signal),
    staleTime: 30 * 60000,
    refetchInterval: 60 * 60000,
    retry: false,
  });
  const rows = (q.data ?? []).map(row => ({ ...row, name: providerDisplayName(row.name) }));
  if (!enabled || !rows.length) return null;
  const update = (row: CliUpdate) => {
    setRuns((prev) => ({ ...prev, [row.agent]: { phase: "running" } }));
    void api("agent/cli-update", { provider: row.agent })
      .then(async () => {
        setRuns((prev) => {
          const next = { ...prev };
          delete next[row.agent];
          return next;
        });
        toast.success(row.name + " updated to " + row.latest);
        await qc.invalidateQueries({ queryKey: ["cli-updates"] });
      })
      .catch((e) =>
        setRuns((prev) => ({ ...prev, [row.agent]: { phase: "failed", error: e instanceof Error ? e.message : String(e) } })),
      );
  };
  const startable = rows.filter((row) => row.runnable && runs[row.agent]?.phase !== "running");
  const label = rows.length === 1 ? "1 update" : rows.length + " updates";
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="-ms-1 inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1 rounded-full bg-foreground/[0.06] px-1.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none data-[state=open]:bg-foreground/10"
              aria-label={label}
            >
              {Object.values(runs).some((r) => r.phase === "running") ? (
                <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
              ) : (
                <Download className="size-3" />
              )}
              <span className="text-2xs text-foreground tabular-nums">{rows.length}</span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          Updates
        </TooltipContent>
      </Tooltip>
      <PopoverContent side="top" align="end" sideOffset={8} className="w-80 p-0" aria-label="Agent updates">
        <div className="flex flex-col p-1">
          <div className="flex min-h-7 items-center gap-2 ps-2 pe-1">
            <span className="text-2xs font-medium text-muted-foreground">Agents</span>
            {startable.length > 1 ? (
              <Button type="button" variant="outline" size="xs" className="ms-auto" onClick={() => startable.forEach(update)}>
                Update all
              </Button>
            ) : null}
          </div>
          {rows.map((row) => (
            <UpdateRow key={row.agent} row={row} state={runs[row.agent]} onUpdate={update} />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
