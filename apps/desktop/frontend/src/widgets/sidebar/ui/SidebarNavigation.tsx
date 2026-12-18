import type { ReactNode } from "react";
import { Activity, Inbox, LayoutDashboard, ListChecks, MessagesSquare, NotebookPen, Search, Settings } from "lucide-react";
import { formatKeys } from "../../../app/platform";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { preloadSettings } from "../../../pages/settings/ui/SettingsOverlay";
import { runCommand, getCommandShortcut } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../shared/router/hash-router";
import { Hint } from "../../../shared/ui/Hint";

export function SidebarNav({ unread, waiting, workspaceId, children }: {
  unread: number;
  waiting: number;
  workspaceId?: string;
  children: ReactNode;
}) {
  const screen = useRouterStore((s) => s.route.screen);
  const navigate = useRouterStore((s) => s.navigate);
  const dashboardEnabled = useSettingsStore((s) => s.settings.agentDashboard);
  const scratchpadEnabled = useSettingsStore((s) => s.settings.scratchpadEnabled);
  const boardOpen = useWorkspaceStore((s) => s.workspaceBoardOpen) || screen === "workspace-board";
  const scratchpadOpen = useWorkspaceStore((s) => s.scratchpadOpen);
  const current = (id: string) => !boardOpen && screen === id ? "page" : undefined;
  const shortcuts = useSettingsStore(s => s.settings.shortcutOverrides);
  const keys = (id: string) => id in shortcuts ? shortcuts[id][0] : getCommandShortcut(id);
  const jumpKeys = keys("jump-palette");
  return (
    <nav aria-label={msg("App navigation")} className="ws-nav">
      <div className="ws-quick">
        <Hint label={msg("Jump to anything")}>
          <button type="button" aria-label={msg("Search")} className="ws-find" onClick={() => runCommand("jump-palette")}>
            <Search />{msg("Search")}
            {jumpKeys?.length ? <kbd>{formatKeys(jumpKeys)}</kbd> : null}
          </button>
        </Hint>
        <Hint label={msg("Tasks")}>
          <button type="button" aria-label={msg("Tasks")} aria-current={current("tasks")} onClick={() => navigate({ screen: "tasks" })}>
            <ListChecks />{msg("Tasks")}
          </button>
        </Hint>
        <Hint label={msg("Open Activity page") + (unread ? " · " + unread : "")}>
          <button type="button" aria-label={msg("Activity")} aria-current={current("activity")} onClick={() => navigate({ screen: "activity" })}>
            <Inbox />{msg("Activity")}
            {unread > 0 && <span className="ws-nav-count">{unread}</span>}
          </button>
        </Hint>
      </div>
      {children}
      <div className="ws-tools">
        <Hint label={msg("Agents") + " · " + msg("Session history")}>
          <button aria-label={msg("Agents")} aria-current={current("agents")} onClick={() => navigate({ screen: "agents", workspaceId })}>
            <MessagesSquare />
          </button>
        </Hint>
        <Hint label={boardOpen ? msg("Close workspace board") : msg("Workspace board")}>
          <button aria-label={msg("Workspace board")} aria-pressed={boardOpen} onClick={() => runCommand("toggle-workspace-board")}>
            <LayoutDashboard />
          </button>
        </Hint>
        {dashboardEnabled && <Hint label={msg("Agent dashboard") + " · " + (waiting ? msg("{{count}} needs you", { count: waiting }) : msg("Live status"))}>
          <button aria-label={msg("Agent dashboard")} aria-current={current("dashboard")} onClick={() => runCommand("toggle-agent-dashboard")}>
            <Activity />
            {waiting > 0 && <span className="ws-nav-count" aria-label={msg("{{count}} needs you", { count: waiting })} />}
          </button>
        </Hint>}
        {scratchpadEnabled && <Hint label={msg("Scratchpad")} keys={keys("toggle-scratchpad")?.join(",")}>
          <button aria-label={msg("Scratchpad")} aria-pressed={scratchpadOpen} onClick={() => runCommand("toggle-scratchpad")}>
            <NotebookPen />
          </button>
        </Hint>}
        <Hint label={msg("Settings")} keys={keys("open-settings")?.join(",")}>
          <button
            className="ws-settings"
            aria-label={msg("Settings")}
            onPointerEnter={preloadSettings}
            onFocus={preloadSettings}
            onClick={() => openSettingsScreen("general")}
          >
            <Settings />
          </button>
        </Hint>
      </div>
    </nav>
  );
}
