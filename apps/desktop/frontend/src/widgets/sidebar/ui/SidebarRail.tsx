import type { ReactNode } from "react";
import { Activity, FolderGit2, History, Inbox, LayoutDashboard, ListChecks, MessagesSquare, Search, Settings, type LucideIcon } from "lucide-react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { preloadSettings } from "../../../pages/settings/ui/SettingsOverlay";
import { getCommandShortcut, runCommand } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../shared/router/hash-router";
import { Hint } from "../../../shared/ui/Hint";

const panels = ["workspaces", "chats", "activity"] as const;
export type SidebarPanel = (typeof panels)[number];

export function readSidebarPanel(): SidebarPanel {
  const saved = localStorage.getItem("sidebar.panel");
  return panels.find((panel) => panel === saved) ?? "workspaces";
}

export function saveSidebarPanel(panel: SidebarPanel) {
  localStorage.setItem("sidebar.panel", panel);
}

function RailButton({ label, hint = label, keys, icon: Icon, badge, ...props }: {
  label: string;
  hint?: string;
  keys?: string[];
  icon: LucideIcon;
  badge?: string;
} & React.ComponentProps<"button">) {
  return (
    <Hint label={hint} keys={keys?.join(",")} side="right">
      <button type="button" aria-label={label} {...props}>
        <Icon />
        {badge && <span className="ws-nav-count" role="img" aria-label={badge} />}
      </button>
    </Hint>
  );
}

export function SidebarRail({ unread, waiting, workspaceId, panel, open, select, children }: {
  unread: number;
  waiting: number;
  workspaceId?: string;
  panel: SidebarPanel;
  open: boolean;
  select: (panel: SidebarPanel) => void;
  children: ReactNode;
}) {
  const screen = useRouterStore((s) => s.route.screen);
  const navigate = useRouterStore((s) => s.navigate);
  const dashboardEnabled = useSettingsStore((s) => s.settings.agentDashboard);
  const shortcuts = useSettingsStore((s) => s.settings.shortcutOverrides);
  const boardOpen = useWorkspaceStore((s) => s.workspaceBoardOpen) || screen === "workspace-board";
  const keys = (id: string) => id in shortcuts ? shortcuts[id][0] : getCommandShortcut(id);
  const page = (id: string) => !boardOpen && screen === id ? "page" as const : undefined;
  const needsYou = waiting > 0 ? msg("{{count}} needs you", { count: waiting }) : undefined;
  const panelButton = (id: SidebarPanel, label: string, icon: LucideIcon, badge?: string) => (
    <RailButton
      label={label}
      hint={badge ? label + " · " + badge : label}
      icon={icon}
      badge={badge}
      aria-pressed={open && panel === id}
      onClick={() => select(id)}
    />
  );
  return (
    <nav aria-label={msg("App navigation")} className="ws-panels">
      <div className="ws-rail">
        <RailButton label={msg("Search")} hint={msg("Jump to anything")} keys={keys("jump-palette")} icon={Search} onClick={() => runCommand("jump-palette")} />
        {panelButton("workspaces", msg("Projects"), FolderGit2)}
        {panelButton("chats", msg("Chats"), MessagesSquare, needsYou)}
        {panelButton("activity", msg("Activity"), Inbox, unread > 0 ? msg("Unread") + ": " + unread : undefined)}
        <hr />
        <RailButton label={msg("Tasks")} icon={ListChecks} aria-current={page("tasks")} onClick={() => navigate({ screen: "tasks" })} />
        <RailButton label={msg("Agents")} hint={msg("Agents") + " · " + msg("Session history")} icon={History} aria-current={page("agents")} onClick={() => navigate({ screen: "agents", workspaceId })} />
        <RailButton label={msg("Workspace board")} hint={boardOpen ? msg("Close workspace board") : undefined} icon={LayoutDashboard} aria-current={boardOpen ? "page" : undefined} onClick={() => runCommand("toggle-workspace-board")} />
        {dashboardEnabled && (
          <RailButton label={msg("Agent dashboard")} hint={msg("Agent dashboard") + " · " + (needsYou ?? msg("Live status"))} icon={Activity} aria-current={page("dashboard")} onClick={() => runCommand("toggle-agent-dashboard")} />
        )}
        <RailButton className="ws-settings" label={msg("Settings")} keys={keys("open-settings")} icon={Settings} onPointerEnter={preloadSettings} onFocus={preloadSettings} onClick={() => openSettingsScreen("general")} />
      </div>
      {open && children}
    </nav>
  );
}
