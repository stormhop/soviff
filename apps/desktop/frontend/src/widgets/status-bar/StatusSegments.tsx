import { AwakeIcon } from "./StatusIcons";
import { msg } from "../../shared/i18n/use-translate";
import {
  commandRegistry,
  runCommand,
  readCommandContext,
} from "../../shared/commands";
import { useEditorCursor } from "../editor/cursor";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  CircleAlert,
  GitCommitHorizontal,
} from "lucide-react";
import { api } from "../../shared/api/client";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { useAgents } from "../../shared/api/activity";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "../../shared/ui/tooltip";
import { useStatusWorkspace } from "./workspace";
import { useLayout } from "../../entities/workspace-layout/model/tabs-store";

import { registerStatusSegment } from "../app-shell/ui/registry";
import { PortsSegment } from "./PortsSegment";
import { CliUpdatesSegment } from "./CliUpdatesSegment";
import { BetaSegment } from "./BetaSegment";
import { ResourceManager } from "./ResourceManager";
import "./status.css";

const awakeOptions = [
  { value: "on", get label() { return msg("On"); }, get description() { return msg("Keep this computer awake continuously"); } },
  { value: "agent", get label() { return msg("While agents work"); }, get description() { return msg("Stay awake while an agent is working"); } },
  { value: "off", get label() { return msg("Off"); }, get description() { return msg("Allow normal system sleep behavior"); } },
];

function agentWorking(status: string) {
  return status === "running" || status === "starting";
}

function Awake() {
  const mode = useSettingsStore((s) => s.settings.keepComputerAwake);
  const update = useSettingsStore((s) => s.updateSettings);
  const { data: agents } = useAgents();
  const active = mode === "on" || (mode === "agent" && agents?.some((agent) => agentWorking(agent.status)));
  const status = msg(mode === "agent" ? (active ? "Active" : "Idle") : mode === "on" ? "On" : "Off");
  const label = msg("Keep computer awake");
  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="inline-flex cursor-pointer items-center rounded px-1 py-0.5 text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
              aria-label={`${label}: ${status}`}
            >
              <AwakeIcon active={!!active} />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>{label}: {status}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="end" sideOffset={8} className="w-64" aria-label={label}>
        <DropdownMenuLabel className="flex items-center justify-between gap-3">
          <span>{label}</span>
          <span className="font-normal text-muted-foreground">{status}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={mode}
          onValueChange={(keepComputerAwake) => void update({ keepComputerAwake })}
        >
          {awakeOptions.map(({ value, label, description }) => (
            <DropdownMenuRadioItem key={value} value={value} className="py-1.5">
              <span className="flex flex-col">
                <span>{label}</span>
                <span className="text-2xs font-normal text-muted-foreground">{description}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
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
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === ws && previousQuery.queryKey[2] === path ? previous : undefined,
  });
  return path && q.data ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-muted-foreground">
          <GitCommitHorizontal className="size-3 shrink-0" />
          <span className="max-w-64 truncate text-2xs font-medium">{q.data}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>{msg("Git blame · ")}{q.data}</TooltipContent>
    </Tooltip>
  ) : null;
}
function Counts() {
  const { data: agents } = useAgents();
  const working = agents?.filter((agent) => agentWorking(agent.status)).length ?? 0;
  const needsYou = agents?.filter((agent) => agent.status === "waiting_approval").length ?? 0;
  if (!working && !needsYou) return null;
  const label = msg("{{v0}} working · {{v1}} needs you", { v0: working, v1: needsYou });
  const badge = (
    <>
      {working > 0 && (
        <span className="inline-flex items-center gap-1">
          <Activity className="size-3" />
          <span className="status-agent-label">{msg("Working")}</span>
          <span>{working}</span>
        </span>
      )}
      {needsYou > 0 && (
        <span className="inline-flex items-center gap-1 text-status-warning-text">
          <CircleAlert className="size-3" />
          <span className="status-agent-label">{msg("Needs you")}</span>
          <span>{needsYou}</span>
        </span>
      )}
    </>
  );
  const badgeClass = "inline-flex h-5 items-center gap-3 rounded px-1 text-2xs tabular-nums text-muted-foreground";
  const command = commandRegistry.get("show-activity");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {command?.enabled?.(readCommandContext()) ? (
          <button
            type="button"
            aria-label={msg("Activity, {{v0}}", { v0: label })}
            className={`${badgeClass} cursor-pointer transition-colors hover:bg-foreground/10 hover:text-foreground`}
            onClick={() => runCommand("show-activity")}
          >
            {badge}
          </button>
        ) : (
          <span aria-label={label} role="img" className={badgeClass}>{badge}</span>
        )}
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
  );
}
for (const [id, render, side, order] of [
  ["awake", () => <Awake />, "right", 1],
  ["blame", () => <Blame />, "right", 2],
  ["resources", () => <ResourceManager />, "right", 3],
  ["ports", () => <PortsSegment />, "right", 4],
  ["activity", () => <Counts />, "end", 5],
  ["cli-updates", () => <CliUpdatesSegment />, "end", 6],
  ["beta", () => <BetaSegment />, "end", 7],
] as const)
  registerStatusSegment({ id, render, side, order });
