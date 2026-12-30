import { useBackgroundChecks } from "../../shared/api/use-background-checks";
import { ResourcesIcon, TerminalIcon } from "./StatusIcons";
import { msg } from "../../shared/i18n/use-translate";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowDown,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Ellipsis,
  Folder,
  HardDrive,
  Terminal,
  Trash2,
} from "lucide-react";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import {
  currentLayout,
  loadLayout,
} from "../../entities/workspace-layout/model/tabs-store";
import { deletable, openCleanup, type Plan } from "../../features/workspace-cleanup/cleanup";
import { api } from "../../shared/api/client";
import { usingKeyboard } from "../../shared/lib/last-input";
import { useRouterStore } from "../../shared/router/hash-router";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { Button } from "../../shared/ui/button";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../shared/ui/popover";
import { RefreshIcon, useRefresh } from "../../shared/ui/refresh-icon";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../shared/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../shared/ui/tooltip";

type Metrics = { cpu: number; rss: number };
type Process = Metrics & {
  pid: number;
  name: string;
  session?: string;
  workspace?: string;
  kind?: string;
  title?: string;
  provider?: string;
};
type Snapshot = Metrics & { processes: Process[] | null; totalMemory?: number };
type Pty = {
  id: string;
  workspaceId: string;
  pid?: number;
  title?: string;
  processTitle?: string;
  cwd: string;
  exited: boolean;
};
type Order = "name" | "cpu" | "rss";
type ResourceGroup = Metrics & { id: string; name: string; rows: Process[] };

const owners = [
  { get label() { return msg("Soviff"); }, color: "bg-agent-working" },
  { get label() { return msg("Agents"); }, color: "bg-primary" },
  { get label() { return msg("Other terminals"); }, color: "bg-foreground/45" },
];
const columns: { key: Order; label: string }[] = [
  { key: "name", get label() { return msg("Name"); } },
  { key: "cpu", get label() { return msg("CPU"); } },
  { key: "rss", get label() { return msg("Memory"); } },
];
const rowClass =
  "grid min-h-7 grid-cols-[minmax(0,1fr)_2.75rem_3.5rem] items-center gap-2 rounded text-xs tabular-nums";

function memory(bytes: number) {
  const megabytes = Math.round(bytes / 2 ** 20);
  return megabytes < 1024
    ? megabytes + " MB"
    : (bytes / 2 ** 30).toFixed(1) + " GB";
}

function diskSize(bytes: number) {
  return bytes > 0 && bytes < 2 ** 20
    ? Math.round(bytes / 1024) + " KB"
    : memory(bytes);
}

function cpu(percent: number) {
  return percent > 0 && percent < 0.5 ? "<1%" : Math.round(percent) + "%";
}

function groupResources(
  processes: Process[],
  workspaceName: (id: string) => string,
) {
  const groups = new Map<string, ResourceGroup>();
  const sessions = new Map<string, Process>();
  const totals = [0, 0, 0];
  for (const process of processes) {
    const owner =
      process.kind === "Agent" ? 1 : process.kind === "Terminal" ? 2 : 0;
    totals[owner] += process.rss;
    const id = process.workspace ?? "";
    let group = groups.get(id);
    if (!group) {
      group = {
        id,
        name: id ? workspaceName(id) : "Soviff",
        cpu: 0,
        rss: 0,
        rows: [],
      };
      groups.set(id, group);
    }
    group.cpu += process.cpu;
    group.rss += process.rss;
    const key =
      process.session && JSON.stringify([id, process.kind, process.session]);
    const session = key ? sessions.get(key) : undefined;
    if (session) {
      session.cpu += process.cpu;
      session.rss += process.rss;
    } else {
      const row = { ...process, name: process.title || process.name };
      group.rows.push(row);
      if (key) sessions.set(key, row);
    }
  }
  return { groups: [...groups.values()], totals };
}

function ResourceMemory({
  totals,
  capacity,
}: {
  totals: number[];
  capacity?: number;
}) {
  const total = totals.reduce((sum, value) => sum + value, 0);
  const scale = Math.max(total, capacity ?? 0, 1);
  return (
    <div className="shrink-0 border-b border-border px-3 py-2.5 text-xs tabular-nums">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{msg("Memory")}</span>
        <span>
          {memory(total)}
          {capacity ? (
            <span className="text-muted-foreground">
              {" "}
              / {Number((capacity / 2 ** 30).toFixed(1))}{msg(" GB")}</span>
          ) : null}
        </span>
      </div>
      <div className="mt-2 grid grid-cols-[minmax(0,auto)_minmax(0,auto)_minmax(0,auto)] justify-between gap-2">
        {owners.map(({ label, color }, index) => (
          <div
            key={label}
            className="flex min-w-0 flex-col gap-0.5 nth-2:items-center last:items-end"
          >
            <span className="flex max-w-full items-center gap-1 text-2xs text-muted-foreground">
              <span
                className={`size-2 shrink-0 rounded-full ${color}`}
                aria-hidden
              />
              <span className="truncate">{label}</span>
            </span>
            <span>{memory(totals[index])}</span>
          </div>
        ))}
      </div>
      <div
        className="mt-2 flex h-1 overflow-hidden rounded-sm bg-foreground/[0.08]"
        aria-hidden
      >
        {owners.map(({ label, color }, index) => (
          <span
            key={label}
            className={color}
            style={{ width: `${(totals[index] / scale) * 100}%` }}
          />
        ))}
      </div>
    </div>
  );
}

function ResourceMetrics({ values }: { values: Metrics }) {
  return (
    <>
      <span className="text-right">{cpu(values.cpu)}</span>
      <span className="text-right">{memory(values.rss)}</span>
    </>
  );
}

export function ResourceManager() {
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("resources");
  const [keyboardTabFocus, setKeyboardTabFocus] = useState(false);
  const [order, setOrder] = useState<Order>("rss");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const workspaces = useWorkspacesStore((store) => store.byId);
  const active = useBackgroundChecks();
  const resources = useQuery({
    enabled: active || open,
    queryKey: ["resources"],
    queryFn: ({ signal }) => api<Snapshot>("resources/read", {}, signal),
    refetchInterval: (query) =>
      query.state.error ? 60000 : open ? 2000 : 30000,
    retry: false,
  });
  const ptys = useQuery({
    queryKey: ["terminal-sessions"],
    queryFn: ({ signal }) => api<Pty[] | null>("pty/list", {}, signal),
    enabled: open && tab === "ptys",
    refetchInterval: open && tab === "ptys" ? 2000 : false,
    retry: false,
  });
  const scan = useMutation({
    mutationFn: async () => {
      const active = Object.values(workspaces).filter(
        (workspace) => !workspace.isArchived && workspace.path,
      );
      const removable = await api<Plan>("workspace/cleanup/list").then(
        (plan) => new Set(plan.rows.filter(deletable).map((row) => row.workspace.id)),
        () => undefined,
      );
      let bytes = 0;
      let removableBytes = 0;
      let failed = 0;
      for (const workspace of active) {
        try {
          const size = await api<number>("workspace/size", { id: workspace.id });
          bytes += size;
          if (removable?.has(workspace.id)) removableBytes += size;
        } catch {
          failed++;
        }
      }
      return {
        bytes,
        removableBytes: removable && removableBytes,
        failed,
        count: active.length,
      };
    },
  });
  const snapshot = resources.data;
  const { groups, totals } = groupResources(snapshot?.processes ?? [], (id) => {
    const workspace = workspaces[id];
    return workspace?.isMain &&
      !workspace.displayNameIsPinned &&
      workspace.branch
      ? workspace.branch
      : workspace?.displayName || id;
  });
  const terminalCount =
    snapshot &&
    groups.reduce(
      (count, group) =>
        count +
        group.rows.filter((row) => row.kind === "Terminal" && row.session)
          .length,
      0,
    );
  const orderRows = (
    a: Metrics & { name: string },
    b: Metrics & { name: string },
  ) =>
    order === "name"
      ? a.name.localeCompare(b.name)
      : b[order] - a[order] || a.name.localeCompare(b.name);

  function refetchResources() {
    const snapshot = resources.refetch({ cancelRefetch: false });
    return tab === "ptys"
      ? Promise.all([snapshot, ptys.refetch({ cancelRefetch: false })])
      : snapshot;
  }

  const { refresh, refreshing } = useRefresh(refetchResources);

  function reviewCleanup() {
    setOpen(false);
    openCleanup();
  }

  async function goToSession(
    workspace: string,
    session: string,
    kind: "terminal" | "agent-session",
  ) {
    try {
      await loadLayout(workspace);
      const existing = currentLayout(workspace)?.tabs.find(
        (item) => item.contentType === kind && item.entityId === session,
      );
      if (!existing) {
        setError(msg("This session has no open tab."));
        return;
      }
      setOpen(false);
      useRouterStore.getState().navigate({
        screen: "workspaces",
        workspaceId: workspace,
        tabId: existing.id,
      });
    } catch (reason) {
      setError(String(reason));
    }
  }

  async function endSession(session: {
    id: string;
    name: string;
    pid: number;
    kind: string;
  }) {
    if (
      !(await confirmAction({
        title: msg("End {{v0}}?", { v0: session.name }),
        confirmLabel: msg("End session"),
        destructive: true,
      }))
    )
      return;
    try {
      await api("resources/end", {
        id: session.id,
        offset: session.pid,
        action: session.kind,
      });
      void refetchResources();
    } catch (reason) {
      setError(String(reason));
    }
  }

  async function killTerminals() {
    if (
      !(await confirmAction({
        title: msg("Kill all terminal sessions?"),
        confirmLabel: msg("Kill all"),
        destructive: true,
      }))
    )
      return;
    try {
      await api("pty/kill-all");
      void refetchResources();
    } catch (reason) {
      setError(String(reason));
    }
  }

  const scanLabel = scan.isPending
    ? msg("Scanning…")
    : !scan.data
      ? msg("Not scanned")
      : scan.data.count > 0 && scan.data.failed === scan.data.count
        ? msg("Scan failed")
        : diskSize(scan.data.bytes) +
          (scan.data.removableBytes === undefined
            ? ""
            : " · " +
              (scan.data.removableBytes
                ? msg("{{size}} can be deleted", { size: diskSize(scan.data.removableBytes) })
                : msg("nothing to delete"))) +
          (scan.data.failed ? msg(" · Partial") : "");

  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        setError("");
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 text-muted-foreground hover:bg-accent/70 aria-expanded:bg-accent aria-expanded:text-foreground aria-expanded:ring-1 aria-expanded:ring-ring"
              aria-label={msg("Resource Manager")}
            >
              <ResourcesIcon />
              {snapshot && <span className="status-resource-values">{cpu(snapshot.cpu)} · {memory(snapshot.rss)}</span>}
              <TerminalIcon />
              <span className="text-2xs tabular-nums">{terminalCount}</span>
              {resources.error && (
                <CircleAlert className="size-3 text-status-warning-text" />
              )}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          <div>{msg("Resource Manager")}</div>
          {snapshot && (
            <div>{msg("CPU ")}{cpu(snapshot.cpu)} · {memory(snapshot.rss)}
            </div>
          )}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        ref={panel}
        side="top"
        align="end"
        sideOffset={6}
        aria-label={msg("Resource Manager")}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          if (usingKeyboard()) return;
          event.preventDefault();
          panel.current?.focus({ preventScroll: true });
        }}
        className="flex h-[min(40rem,var(--radix-popover-content-available-height))] w-[26rem] max-w-[calc(100vw-1rem)] flex-col rounded-lg border-border bg-popover shadow-floating"
      >
        <Tabs
          value={tab}
          onValueChange={(value) => {
            setTab(value);
            setError("");
          }}
          className="min-h-0 flex-1 gap-0"
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
            <TabsList
              variant="line"
              size="header"
              className="resource-manager-tabs"
              data-keyboard-focus={keyboardTabFocus}
              onPointerDownCapture={() => setKeyboardTabFocus(false)}
              onKeyDownCapture={() => setKeyboardTabFocus(usingKeyboard())}
              onFocusCapture={() => setKeyboardTabFocus(usingKeyboard())}
            >
              <TabsTrigger value="resources">
                <Activity className="size-3" />{msg("Resources")}</TabsTrigger>
              <TabsTrigger value="ptys">
                <Terminal className="size-3" />{msg("PTY")}</TabsTrigger>
            </TabsList>
            <div className="flex items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className="text-muted-foreground"
                    aria-label={msg("Refresh")}
                    aria-busy={refreshing}
                    disabled={refreshing}
                    onClick={() => void refresh()}
                  >
                    <RefreshIcon busy={refreshing} className="size-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">{msg("Refresh")}</TooltipContent>
              </Tooltip>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="-mr-1 text-muted-foreground"
                    aria-label={msg("More actions")}
                  >
                    <Ellipsis className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={reviewCleanup}>
                    <Folder className="size-3.5" />{msg("Clean up workspaces")}</DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => void killTerminals()}
                  >
                    <Trash2 className="size-3.5" />{msg("Kill all terminal sessions…")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          {error && (
            <p
              role="alert"
              className="shrink-0 border-b border-border px-3 py-1.5 text-2xs text-destructive"
            >
              {error}
            </p>
          )}
          <TabsContent
            value="resources"
            className="flex min-h-0 flex-col data-[state=inactive]:hidden"
          >
            {resources.error && (
              <p role="alert" className="px-3 py-2 text-xs text-destructive">
                {String(resources.error)}
              </p>
            )}
            {snapshot ? (
              <>
                <ResourceMemory
                  totals={totals}
                  capacity={snapshot.totalMemory}
                />
                <div
                  className={`${rowClass} shrink-0 rounded-none border-b border-border px-3 text-2xs text-muted-foreground`}
                >
                  {columns.map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={order === key}
                      onClick={() => setOrder(key)}
                      className={`flex items-center gap-0.5 hover:text-foreground ${key === "name" ? "" : "justify-end"} ${order === key ? "text-foreground" : ""}`}
                    >
                      {key !== "name" && order === key && (
                        <ArrowDown className="size-3 shrink-0" />
                      )}
                      {label}
                      {key === "name" && order === key && (
                        <ArrowDown className="size-3 shrink-0" />
                      )}
                    </button>
                  ))}
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1 scrollbar-sleek">
                  {groups
                    .sort(
                      (a, b) =>
                        Number(!a.id) - Number(!b.id) || orderRows(a, b),
                    )
                    .map((group) => {
                      const isExpanded = expanded[group.id] ?? !!group.id;
                      return (
                        <section key={group.id} aria-label={group.name}>
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            className={`${rowClass} w-full px-1 text-left font-medium hover:bg-accent/60`}
                            onClick={() =>
                              setExpanded((current) => ({
                                ...current,
                                [group.id]: !isExpanded,
                              }))
                            }
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              {isExpanded ? (
                                <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                              )}
                              <span className="truncate">{group.name}</span>
                            </span>
                            <ResourceMetrics values={group} />
                          </button>
                          {isExpanded &&
                            group.rows.sort(orderRows).map((row) => (
                              <div
                                key={row.pid}
                                className={`${rowClass} group/resource px-1 text-muted-foreground hover:bg-accent/60`}
                              >
                                <div className="flex min-w-0 items-center gap-1.5 pl-[18px] text-foreground">
                                  {row.kind === "Agent" ? (
                                    <AgentIcon
                                      agent={row.provider || ""}
                                      className="size-3 shrink-0 text-muted-foreground"
                                    />
                                  ) : (
                                    <span
                                      className={`mx-[3px] size-1.5 shrink-0 rounded-full ${row.kind === "Terminal" ? "bg-status-success" : "bg-muted-foreground"}`}
                                      aria-hidden
                                    />
                                  )}
                                  {row.workspace && row.session ? (
                                    <button
                                      type="button"
                                      className="min-w-0 truncate text-left hover:text-primary"
                                      onClick={() =>
                                        void goToSession(
                                          row.workspace!,
                                          row.session!,
                                          row.kind === "Agent"
                                            ? "agent-session"
                                            : "terminal",
                                        )
                                      }
                                    >
                                      {row.name}
                                    </button>
                                  ) : (
                                    <span className="min-w-0 truncate">
                                      {row.name}
                                    </span>
                                  )}
                                  {row.session && (
                                    <button
                                      type="button"
                                      className="ml-auto shrink-0 rounded p-0.5 opacity-0 group-focus-within/resource:opacity-100 group-hover/resource:opacity-100 hover:text-destructive"
                                      aria-label={msg("End {{v0}}", { v0: row.name })}
                                      onClick={() =>
                                        void endSession({
                                          id: row.session!,
                                          name: row.name,
                                          pid: row.pid,
                                          kind: row.kind || "",
                                        })
                                      }
                                    >
                                      <Trash2 className="size-3" />
                                    </button>
                                  )}
                                </div>
                                <ResourceMetrics values={row} />
                              </div>
                            ))}
                        </section>
                      );
                    })}
                </div>
              </>
            ) : (
              <div className="flex-1 px-3 py-2 text-xs text-muted-foreground">
                {resources.isPending && <span className="loading-cue">{msg("Loading…")}</span>}
              </div>
            )}
            <div className="shrink-0 border-t border-border p-1 text-xs">
              <button
                type="button"
                onClick={reviewCleanup}
                className="flex min-h-7 w-full items-center gap-1.5 rounded px-2 text-left hover:bg-accent/60"
              >
                <Folder className="size-3 shrink-0" />{msg("Clean up workspaces")}<ChevronRight className="ml-auto size-3 shrink-0 text-muted-foreground" />
              </button>
              <div className="flex min-h-7 items-center gap-1.5 px-2 py-1">
                <HardDrive className="size-3 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate">{msg("Workspace size")}</div>
                  <div className="truncate text-2xs text-muted-foreground" role="status">
                    {scanLabel}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={scan.isPending}
                  onClick={() => scan.mutate()}
                  className="shrink-0 rounded px-1 py-0.5 font-medium hover:bg-accent disabled:opacity-50"
                >
                  {msg("Scan")}
                </button>
                <button
                  type="button"
                  onClick={reviewCleanup}
                  className="shrink-0 rounded px-1 py-0.5 font-medium hover:bg-accent"
                >
                  {msg("Review")}
                </button>
              </div>
            </div>
          </TabsContent>
          <TabsContent
            value="ptys"
            className="min-h-0 overflow-y-auto scrollbar-sleek data-[state=inactive]:hidden"
          >
            {ptys.error && (
              <p role="alert" className="p-3 text-xs text-destructive">
                {String(ptys.error)}
              </p>
            )}
            {ptys.isPending && (
              <p className="loading-cue p-3 text-xs text-muted-foreground">{msg("Loading terminals…")}</p>
            )}
            {ptys.isSuccess && !ptys.data?.length && (
              <p className="p-3 text-xs text-muted-foreground">{msg("No local PTYs")}</p>
            )}
            {ptys.data?.map((pty) => {
              const name = pty.title || pty.processTitle || "Terminal";
              return (
                <div
                  key={pty.id}
                  className="flex items-center gap-2 border-b border-border px-3 py-2 text-xs"
                >
                  <Terminal className="size-3 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      className="block max-w-full truncate hover:text-primary"
                      disabled={!pty.workspaceId}
                      onClick={() =>
                        void goToSession(pty.workspaceId, pty.id, "terminal")
                      }
                    >
                      {name}
                    </button>
                    <div className="truncate text-2xs text-muted-foreground">
                      {pty.cwd}
                    </div>
                  </div>
                  <span className="shrink-0 text-2xs text-muted-foreground">
                    {pty.exited ? msg("Exited") : msg("Running")}
                  </span>
                  {!pty.exited && pty.pid && (
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        void endSession({
                          id: pty.id,
                          name,
                          pid: pty.pid!,
                          kind: "Terminal",
                        })
                      }
                    >
                      {msg("End")}
                    </Button>
                  )}
                </div>
              );
            })}
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}
