import { openCleanup } from "../../features/workspace-cleanup/cleanup";
import {
  commandRegistry,
  runCommand,
  readCommandContext,
} from "../../shared/commands";
import { useEditorCursor } from "../editor/cursor";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Coffee,
  GitCommitHorizontal,
  MemoryStick,
} from "lucide-react";
import { api } from "../../shared/api/client";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "../../shared/ui/popover";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useAgents } from "../../shared/api/activity";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "../../shared/ui/tooltip";
import { useStatusWorkspace } from "./workspace";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useLayout } from "../../entities/workspace-layout/model/tabs-store";

import { registerStatusSegment } from "../app-shell/ui/registry";
import { PortsSegment } from "./PortsSegment";
import { CliUpdatesSegment } from "./CliUpdatesSegment";
import "./status.css";
import { confirmAction } from "../../shared/ui/confirm-dialog";

function Panel({
  label,
  chip,
  children,
  onOpen,
  preview,
}: {
  label: string;
  chip: ReactNode;
  children: ReactNode;
  onOpen?: (v: boolean) => void;
  preview?: ReactNode;
}) {
  const trigger = (
    <PopoverTrigger asChild>
      <button aria-label={label}>{chip}</button>
    </PopoverTrigger>
  );
  return (
    <Popover onOpenChange={onOpen}>
      {preview ? (
        <Tooltip delayDuration={100}>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent
            variant="tab-preview"
            showArrow={false}
            side="top"
            align="start"
            sideOffset={6}
          >
            {preview}
          </TooltipContent>
        </Tooltip>
      ) : (
        trigger
      )}
      <PopoverContent
        side="top"
        align="end"
        className="hk-status-panel"
        aria-label={label}
      >
        {!preview && <h3>{label}</h3>}
        {children}
      </PopoverContent>
    </Popover>
  );
}
function Awake() {
  const mode = useSettingsStore((s) => s.settings.keepComputerAwake);
  const update = useSettingsStore((s) => s.updateSettings);
  return (
    <Panel
      label="Keep awake"
      chip={
        <>
          <Coffee size={13} />
          Keep awake
        </>
      }
    >
      {["on", "agent", "off"].map((v) => (
        <button
          key={v}
          aria-pressed={mode === v}
          onClick={() => void update({ keepComputerAwake: v })}
        >
          {v === "agent"
            ? "While agents work"
            : v === "on"
              ? "Always on"
              : "Off"}
        </button>
      ))}
    </Panel>
  );
}
type Proc = {
  pid: number;
  parent: number;
  cpu: number;
  rss: number;
  name: string;
  depth: number;
  kind?: string;
  session?: string;
  workspace?: string;
};
function memory(n: number) {
  return n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.round(n / 1e6) + " MB";
}
function Resources() {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const workspaces = useWorkspacesStore((s) => s.byId);
  const q = useQuery({
    queryKey: ["resources"],
    queryFn: ({ signal }) =>
      api<{ cpu: number; rss: number; pressure: string; processes: Proc[] }>(
        "resources/read",
        {},
        signal,
      ),
    refetchInterval: (q) => (q.state.error ? 60000 : open ? 2000 : 30000),
    retry: false,
  });
  const d = q.data;
  const groups: Record<string, Proc[]> = {};
  for (const p of d?.processes || []) {
    (groups[p.workspace || ""] ??= []).push(p);
  }
  return (
    <Panel
      label="Resource Manager"
      onOpen={setOpen}
      chip={
        <>
          <MemoryStick size={12} />
          {d ? `CPU ${d.cpu.toFixed(0)}% · ${memory(d.rss)}` : "Resources"}
        </>
      }
    >
      <button onClick={() => openCleanup()}>Clean up workspaces…</button>
      {d?.pressure && <p>Memory pressure · {d.pressure}</p>}
      {Object.entries(groups).map(([id, rows]) => (
        <section key={id}>
          <h4>{workspaces[id]?.displayName || id || "Hunklo"}</h4>
          {rows?.map((p) => (
            <div
              key={p.pid}
              className="hk-proc"
              style={{ paddingLeft: Math.min(p.depth, 8) * 8 }}
            >
              <span>
                {p.kind === "Daemon" ? "ptyd" : p.name}
                <small>PID {p.pid}</small>
              </span>
              <span>{p.cpu.toFixed(1)}%</span>
              <span>{memory(p.rss)}</span>
              {p.session &&
                !d?.processes.some(
                  (x) => x.pid === p.parent && x.session === p.session,
                ) && (
                  <button
                    aria-label={`Kill session ${p.name}`}
                    onClick={async () => {
                      if (!(await confirmAction({ title: `Kill ${p.name} session?`, confirmLabel: "Kill", destructive: true }))) return;
                      try {
                        await api("resources/end", {
                          id: p.session,
                          action: p.kind,
                          offset: p.pid,
                        });
                        await q.refetch();
                      } catch (e) {
                        setError(String(e));
                      }
                    }}
                  >
                    Kill session
                  </button>
                )}
            </div>
          ))}
        </section>
      ))}
      {(error || q.error) && <p role="alert">{error || String(q.error)}</p>}
    </Panel>
  );
}
function Blame() {
  const ws = useStatusWorkspace();
  const l = useLayout(ws);
  const tab = l?.tabs.find(
    (t) => t.id === l.groups.find((g) => g.id === l.activeGroupId)?.activeTabId,
  );
  const path = tab?.contentType === "editor" ? tab.entityId : "";
  const offset = useEditorCursor((s) =>
    s.tab === tab?.id ? s.line : tab?.location?.line || 1,
  );
  const q = useQuery({
    queryKey: ["status-blame", ws, path, offset],
    queryFn: ({ signal }) =>
      api<string>("status/blame", { workspaceId: ws, path, offset }, signal),
    enabled: !!ws && !!path,
  });
  return path && q.data ? (
    <>
      <GitCommitHorizontal size={13} /> {q.data}
    </>
  ) : null;
}
function Counts() {
  const { data: agents } = useAgents();
  if (!agents) return null;
  const working = agents.filter(
    (t) => t.status === "running" || t.status === "starting",
  ).length;
  const needsYou = agents.filter((t) => t.status === "waiting_approval").length;
  const label = (
    <>
      <Activity size={12} />
      {working} working · {needsYou} needs you
    </>
  );
  const command = commandRegistry.get("toggle-agent-dashboard");
  return command?.enabled?.(readCommandContext()) ? (
    <button
      className="status-attention"
      onClick={() => runCommand("toggle-agent-dashboard")}
    >
      {label}
    </button>
  ) : (
    <>{label}</>
  );
}
for (const [id, render, side, order] of [
  ["activity", () => <Counts />, "right", 1],
  ["ports", () => <PortsSegment />, "right", 2],
  ["resources", () => <Resources />, "right", 3],
  ["awake", () => <Awake />, "right", 4],
  ["blame", () => <Blame />, "right", 5],
  ["cli-updates", () => <CliUpdatesSegment />, "right", 6],
] as const)
  registerStatusSegment({ id, render, side, order });
