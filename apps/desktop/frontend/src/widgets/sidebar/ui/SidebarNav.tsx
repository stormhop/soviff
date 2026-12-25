import type { ComponentProps, ComponentType } from "react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { preloadSettings } from "../../../pages/settings/ui/SettingsOverlay";
import { formatKeys } from "../../../app/platform";
import { getCommandShortcut, runCommand } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { underlyingRoute, useRouterStore } from "../../../shared/router/hash-router";
import { ActivityIcon, SettingsIcon, TasksIcon } from "../../../shared/ui/rail-icons";

function NavRow({ label, command, icon: Icon, children, ...props }: {
  label: string;
  command?: string;
  icon: ComponentType;
} & ComponentProps<"button">) {
  const shortcuts = useSettingsStore((s) => s.settings.shortcutOverrides);
  const keys = !command ? undefined : command in shortcuts ? shortcuts[command][0] : getCommandShortcut(command);
  return (
    <button type="button" className="ws-nav-row" aria-label={label} {...props}>
      <Icon />
      <span className="truncate">{label}</span>
      {!!keys?.length && <kbd>{formatKeys(keys)}</kbd>}
      {children}
    </button>
  );
}

export function SidebarNav({ unread, waiting, activityOpen, toggleActivity }: {
  unread: number;
  waiting: number;
  activityOpen: boolean;
  toggleActivity: () => void;
}) {
  const tasks = useRouterStore((s) => underlyingRoute(s).screen === "tasks");
  const badge = [
    waiting > 0 && msg("{{count}} needs you", { count: waiting }),
    unread > 0 && msg("Unread") + ": " + unread,
  ].filter(Boolean).join(" · ");
  const count = waiting || unread;
  return (
    <nav aria-label={msg("App navigation")} className="ws-nav">
      <NavRow
        label={msg("Tasks")}
        command="open-tasks"
        icon={TasksIcon}
        aria-current={tasks ? "page" : undefined}
        onClick={() => runCommand("open-tasks")}
      />
      <NavRow label={msg("Activity inbox")} icon={ActivityIcon} aria-pressed={activityOpen} onClick={toggleActivity}>
        {badge && (
          <span className="ws-nav-count" role="img" aria-label={badge} data-waiting={waiting > 0 || undefined}>
            {count > 99 ? "99+" : count}
          </span>
        )}
      </NavRow>
    </nav>
  );
}

export function SidebarFooter() {
  return (
    <footer className="ws-footer">
      <NavRow
        label={msg("Settings")}
        command="open-settings"
        icon={SettingsIcon}
        onPointerEnter={preloadSettings}
        onFocus={preloadSettings}
        onClick={() => openSettingsScreen("general")}
      />
    </footer>
  );
}
