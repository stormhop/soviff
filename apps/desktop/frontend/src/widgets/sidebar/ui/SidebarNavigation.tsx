import { msg } from "../../../shared/i18n/use-translate";
import { Settings } from "lucide-react";
import { ActivityIcon, AgentsIcon, BoardIcon, DashboardIcon, JumpIcon, ProjectsIcon, TasksIcon } from "../../../shared/ui/rail-icons";
import { useRouterStore } from "../../../shared/router/hash-router";
import { runCommand, getCommandShortcut } from "../../../shared/commands";
import { formatKeys } from "../../../app/platform";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { Hint } from "../../../shared/ui/Hint";

export function SidebarNav({ unread, waiting, workspaceId, reveal }: {
  unread: number;
  waiting: number;
  workspaceId?: string;
  reveal: () => void;
}) {
  const screen = useRouterStore((s) => s.route.screen);
  const navigate = useRouterStore((s) => s.navigate);
  const dashboardEnabled = useSettingsStore((s) => s.settings.agentDashboard);
  const boardOpen = useWorkspaceStore((s) => s.workspaceBoardOpen) || screen === "workspace-board";
  const current = (id: string) => !boardOpen && screen === id ? "page" : undefined;
  const jumpKeys = getCommandShortcut("jump-palette")?.join(",");
  const shortcuts = useSettingsStore(s => s.settings.shortcutOverrides);
  const settingsKeys = "open-settings" in shortcuts ? shortcuts["open-settings"][0] : getCommandShortcut("open-settings");
  const shortcut = settingsKeys ? formatKeys(settingsKeys) : "";
  function home() {
    const store = useWorkspaceStore.getState();
    store.setWorkspaceBoardOpen(false);
    if (!store.sidebarOpen) store.setSidebarOpen(true);
    reveal();
    if (screen !== "workspaces") navigate({ screen: "workspaces", workspaceId });
  }
  return (
    <nav aria-label={msg("App navigation")} className="ws-nav scrollbar-sleek">
      <Hint label={msg("Projects")}>
        <button aria-label={msg("Projects")} aria-current={current("workspaces")} onClick={home}>
          <ProjectsIcon />
        </button>
      </Hint>
      <Hint label={msg("Jump to anything")} keys={jumpKeys}>
        <button aria-label={msg("Search")} className="ws-find" onClick={() => runCommand("jump-palette")}>
          <JumpIcon />
        </button>
      </Hint>
      <hr />
      <Hint label={msg("Agents") + " · " + msg("Session history")}>
        <button aria-label={msg("Agents")} aria-current={current("agents")} onClick={() => navigate({ screen: "agents", workspaceId })}>
          <AgentsIcon />
        </button>
      </Hint>
      <Hint label={msg("Tasks")}>
        <button aria-label={msg("Tasks")} aria-current={current("tasks")} onClick={() => navigate({ screen: "tasks" })}>
          <TasksIcon />
        </button>
      </Hint>
      <Hint label={boardOpen ? msg("Close workspace board") : msg("Workspace board")}>
        <button aria-label={msg("Workspace board")} aria-pressed={boardOpen} onClick={() => runCommand("toggle-workspace-board")}>
          <BoardIcon />
        </button>
      </Hint>
      {dashboardEnabled && <Hint label={msg("Agent dashboard") + " · " + (waiting ? msg("{{count}} needs you", { count: waiting }) : msg("Live status"))}>
        <button aria-label={msg("Agent dashboard")} aria-current={current("dashboard")} onClick={() => runCommand("toggle-agent-dashboard")}>
          <DashboardIcon />
          {waiting > 0 && <span className="ws-nav-count" aria-label={msg("{{count}} needs you", { count: waiting })} />}
        </button>
      </Hint>}
      <span className="grow" />
      <hr />
      <Hint label={msg("Open Activity page") + (unread ? " · " + unread : "")}>
        <button aria-label={msg("Activity")} aria-current={current("activity")} onClick={() => navigate({ screen: "activity" })}>
          <ActivityIcon />
          {unread > 0 && <span className="ws-nav-count">{unread}</span>}
        </button>
      </Hint>
      <Hint label={[msg("Settings"), shortcut].filter(Boolean).join("  ")}>
        <button className="ws-settings" aria-label={msg("Settings")} onClick={() => openSettingsScreen("general")}>
          <Settings size={17} />
        </button>
      </Hint>
    </nav>
  );
}
