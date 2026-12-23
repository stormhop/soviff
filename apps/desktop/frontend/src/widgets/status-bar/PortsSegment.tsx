import { PortsIcon } from "./StatusIcons";
import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Copy, ExternalLink, FolderOpen, LoaderCircle, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../../shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { api } from "../../shared/api/client";
import { groupPorts, useWorkspacePorts, type PortGroup, type PortOwner, type WorkspacePort } from "../../shared/api/ports";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { useStatusWorkspace } from "./workspace";

const address = (port: WorkspacePort) => "localhost:" + port.port;

function PortAction({ label, onClick, disabled, children }: { label: string; onClick: (event: MouseEvent<HTMLButtonElement>) => void; disabled?: boolean; children: ReactNode }) {
  const button = (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      className="size-5 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:text-muted-foreground/35"
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick(event);
        if (event.detail > 0) event.currentTarget.blur();
      }}
    >
      {children}
    </Button>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>{disabled ? <span className="inline-flex">{button}</span> : button}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="z-[70]">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

function PortRow({ port, owner, ws, external }: { port: WorkspacePort; owner?: PortOwner; ws: string; external?: boolean }) {
  const qc = useQueryClient();
  const process = port.command || "PID " + port.pid;
  return (
    <div data-port={port.port} className="group/port grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-2 rounded-md px-2 py-1.5 hover:bg-accent/50">
      <span className="font-mono text-xs font-semibold tabular-nums text-foreground select-text">{port.port}</span>
      <div className="min-w-0 space-y-0.5">
        <div className="relative flex h-5 min-w-0 items-center">
          <span className="block min-w-0 truncate text-2xs text-muted-foreground select-text">{process}</span>
          <div className="absolute inset-y-0 right-0 flex items-center gap-0.5 rounded-md border border-border/40 bg-popover/95 px-0.5 opacity-0 shadow-xs transition-opacity group-focus-within/port:opacity-100 group-hover/port:opacity-100">
            <PortAction
              label={msg("Open in Browser")}
              onClick={() =>
                void api("terminal/open-link", { text: "http://localhost:" + port.port }).catch((e) =>
                  toast.error(e instanceof Error ? e.message : String(e)),
                )
              }
            >
              <ExternalLink className="size-3" />
            </PortAction>
            <PortAction
              label={msg("Copy ") + address(port)}
              onClick={() =>
                void navigator.clipboard
                  .writeText(address(port))
                  .then(() => toast.success("Copied " + address(port)))
                  .catch((e) => toast.error(String(e)))
              }
            >
              <Copy className="size-3" />
            </PortAction>
            <PortAction
              label={msg("Stop Process")}
              disabled={!owner}
              onClick={() =>
                void api("ports/stop", { workspaceId: owner!.id, text: port.pid, offset: port.port })
                  .then(() => {
                    toast.success("Stopped process on " + port.port);
                    return qc.invalidateQueries({ queryKey: ["ports"] });
                  })
                  .catch((e) => toast.error(e instanceof Error ? e.message : String(e)))
              }
            >
              <Trash2 className="size-3" />
            </PortAction>
          </div>
        </div>
        <div className="truncate text-3xs text-muted-foreground/70 select-text">{external ? msg("external") : address(port)}</div>
      </div>
    </div>
  );
}

function GroupRows({ group, ws }: { group: PortGroup; ws: string }) {
  return (
    <section className="border-t border-border/40 first:border-t-0">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border/40 bg-popover px-3 py-2">
        <span className="min-w-0 truncate text-xs font-medium text-foreground">{group.owner.displayName}</span>
        <div className="flex shrink-0 items-center gap-1">
          <PortAction
            label={msg("Go to Workspace")}
            onClick={() => useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: group.owner.id })}
          >
            <FolderOpen className="size-3" />
          </PortAction>
          <span className="font-mono text-3xs text-muted-foreground/70">{group.ports.length}</span>
        </div>
      </div>
      <div className="px-1 pb-1">
        {group.ports.map((port) => (
          <PortRow key={port.pid + ":" + port.port} port={port} owner={group.owner} ws={ws} />
        ))}
      </div>
    </section>
  );
}

export function PortsSegment() {
  const ws = useStatusWorkspace();
  const visible = useWorkspaceStore((s) => s.statusBar !== "hidden");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!visible) setOpen(false);
  }, [visible]);
  const [externalOpen, setExternalOpen] = useState(false);
  const q = useWorkspacePorts(visible ? ws : "", open);
  const byId = useWorkspacesStore((s) => s.byId);
  const owners = useMemo(
    () =>
      Object.values(byId)
        .filter((w) => !w.isArchived && w.path)
        .map((w) => ({ id: w.id, path: w.path, displayName: w.displayName })),
    [byId],
  );
  const active = owners.find((o) => o.id === ws);
  const { groups, external, workspaceCount } = useMemo(() => groupPorts(q.data ?? [], owners, active), [q.data, owners, active]);
  if (!ws) return null;
  return (
    <Popover
      open={visible && open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void q.refetch();
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 hover:bg-accent/70"
              aria-label={msg("Ports, ") + workspaceCount + (workspaceCount === 1 ? msg(" workspace port") : msg(" workspace ports"))}
            >
              {q.isFetching && open ? <LoaderCircle className="size-3 animate-spin text-muted-foreground" /> : <PortsIcon />}
              <span className="text-2xs font-medium tabular-nums text-muted-foreground">{workspaceCount}</span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          {msg("Ports — ") + workspaceCount + (workspaceCount === 1 ? msg(" workspace port") : msg(" workspace ports")) + (external.length ? " · " + external.length + msg(" external") : "")}
        </TooltipContent>
      </Tooltip>
      {visible && <PopoverContent side="top" align="end" sideOffset={8} className="w-[24rem] max-w-[calc(100vw-2rem)] p-0" onOpenAutoFocus={(event) => event.preventDefault()}>
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5 text-2xs font-medium text-foreground">
            <PortsIcon />
            <span className="truncate">{msg("Ports")}</span>
          </div>
          <span className="text-2xs tabular-nums text-muted-foreground">
            {workspaceCount}{msg(" workspace · ")}{external.length}{msg(" external")}</span>
        </div>
        {q.error ? (
          <div className="px-3 py-3 text-xs text-muted-foreground">{msg("Port scan unavailable: ")}{q.error.message}</div>
        ) : (
          <div className="max-h-[28rem] overflow-y-auto scrollbar-sleek">
            {groups.length > 0 ? (
              groups.map((group) => <GroupRows key={group.owner.id} group={group} ws={ws} />)
            ) : (
              <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                {q.isLoading ? <span className="loading-cue">{msg("Scanning for workspace ports...")}</span> : msg("No workspace ports detected")}
              </div>
            )}
            <section className="border-t border-border/60">
              <button
                type="button"
                className="sticky top-0 z-10 flex w-full items-center gap-1.5 border-b border-border/40 bg-popover px-3 py-2 text-left text-2xs font-medium tracking-[0.05em] text-muted-foreground uppercase hover:bg-[color-mix(in_srgb,var(--accent)_50%,var(--popover))] hover:text-foreground"
                aria-expanded={externalOpen}
                onClick={() => setExternalOpen((value) => !value)}
              >
                <span className="min-w-0 truncate">{msg("External Ports")}</span>
                <span className="ml-auto shrink-0 font-mono text-3xs">{external.length}</span>
                {externalOpen ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
              </button>
              {externalOpen && (
                <div className="px-1 pb-1">
                  {external.length > 0 ? (
                    external.map((port) => <PortRow key={port.pid + ":" + port.port} port={port} ws={ws} external />)
                  ) : (
                    <div className="px-2 py-2 text-xs text-muted-foreground">{msg("No external ports detected")}</div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}
      </PopoverContent>}
    </Popover>
  );
}
