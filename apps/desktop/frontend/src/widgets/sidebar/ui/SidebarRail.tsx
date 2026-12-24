import type { ComponentType, ReactNode } from "react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import type { SidebarPanel } from "../../../entities/ui-layout/model/sidebar-panel";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { preloadSettings } from "../../../pages/settings/ui/SettingsOverlay";
import { getCommandShortcut, runCommand } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { underlyingRoute, useRouterStore } from "../../../shared/router/hash-router";
import { Hint } from "../../../shared/ui/Hint";
import { ActivityIcon, ProjectsIcon, SearchIcon, SettingsIcon, TasksIcon } from "../../../shared/ui/rail-icons";

function RailButton({ label, hint = label, keys, icon: Icon, badge, ...props }: {
  label: string;
  hint?: string;
  keys?: string[];
  icon: ComponentType;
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

export function SidebarRail({ unread, waiting, panel, open, showProjects, toggleActivity, children }: {
  unread: number;
  waiting: number;
  panel: SidebarPanel;
  open: boolean;
  showProjects: () => void;
  toggleActivity: () => void;
  children: ReactNode;
}) {
  const screen = useRouterStore((s) => underlyingRoute(s).screen);
  const projectsHidden = useWorkspaceStore((s) => !s.sidebarOpen);
  const navigate = useRouterStore((s) => s.navigate);
  const shortcuts = useSettingsStore((s) => s.settings.shortcutOverrides);
  const keys = (id: string) => id in shortcuts ? shortcuts[id][0] : getCommandShortcut(id);
  const page = (id: string) => screen === id ? "page" as const : undefined;
  const badge = [
    waiting > 0 && msg("{{count}} needs you", { count: waiting }),
    unread > 0 && msg("Unread") + ": " + unread,
  ].filter(Boolean).join(" · ");
  return (
    <nav aria-label={msg("App navigation")} className="ws-panels">
      <div className="ws-rail">
        <RailButton label={msg("Projects")} icon={ProjectsIcon} aria-pressed={open && panel === "workspaces"} onClick={showProjects} />
        <hr />
        <RailButton label={msg("Tasks")} icon={TasksIcon} aria-current={page("tasks")} onClick={() => navigate({ screen: "tasks" })} />
        {!open && projectsHidden && <RailButton label={msg("Search")} hint={msg("Jump to anything")} keys={keys("jump-palette")} icon={SearchIcon} onClick={() => runCommand("jump-palette")} />}
        <RailButton
          className="ws-activity"
          label={msg("Activity")}
          hint={[msg("Activity"), badge].filter(Boolean).join(" · ")}
          icon={ActivityIcon}
          badge={badge}
          aria-pressed={open && panel === "activity"}
          onClick={toggleActivity}
        />
        <RailButton className="ws-settings" label={msg("Settings")} keys={keys("open-settings")} icon={SettingsIcon} onPointerEnter={preloadSettings} onFocus={preloadSettings} onClick={() => openSettingsScreen("general")} />
      </div>
      {open && children}
    </nav>
  );
}
