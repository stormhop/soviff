import type { ComponentProps, ComponentType } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EyeOff, Plug, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { pausedAccount, spaceConnected, spaceName, useActiveSpace } from "../../../entities/space/model/spaces";
import { openSettingsScreen, openSpaceSettings } from "../../../entities/workspace/model/workspace-actions";
import { switchService } from "../../../features/spaces/connect-account";
import { serviceIcons, services, useConnections, useRejected, type Service } from "../../../features/spaces/connections";
import { preloadSettings } from "../../../pages/settings/ui/SettingsOverlay";
import { formatKeys } from "../../../app/platform";
import { reportError } from "../../../shared/api/activity";
import { getCommandShortcut } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { underlyingRoute, useRouterStore } from "../../../shared/router/hash-router";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../../shared/ui/context-menu";
import { ActivityIcon, SettingsIcon } from "../../../shared/ui/rail-icons";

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

function ServiceRow({ service }: { service: Service }) {
  const route = useRouterStore(underlyingRoute);
  const space = useActiveSpace();
  const host = useConnections().of(space, service)?.host;
  const rejected = useRejected(space, service);
  const client = useQueryClient();
  const toggle = (on: boolean) => space && switchService(client, space.id, service, on).catch(reportError);
  const hide = async () => {
    if (!space) return;
    await toggle(false);
    toast(msg("{{provider}} is off in “{{space}}”", { provider: service, space: spaceName(space) }), {
      action: { label: msg("Undo"), onClick: () => void toggle(true) },
    });
  };
  const row = (
    <NavRow
      label={service}
      icon={serviceIcons[service]}
      data-task-source={service.toLowerCase()}
      aria-current={route.screen === "tasks" && route.source === service ? "page" : undefined}
      onClick={() => useRouterStore.getState().navigate({ screen: "tasks", source: service })}
    >
      <span className="ws-nav-host">{host}</span>
      {rejected && <span className="ws-nav-rejected" role="img" aria-label={msg("Token rejected")} />}
    </NavRow>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={() => space && openSpaceSettings(space.id)}><Settings2 />{msg("Configure")}</ContextMenuItem>
        <ContextMenuItem onSelect={() => void hide()}><EyeOff />{msg("Turn off in this space")}</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function SidebarNav() {
  const space = useActiveSpace();
  const connected = services.filter((service) => spaceConnected(space, service));
  return (
    <nav aria-label={msg("App navigation")} className="ws-nav">
      {connected.map((service) => <ServiceRow key={service} service={service} />)}
      {space && !connected.length && !services.some((service) => pausedAccount(space, service)) && (
        <NavRow label={msg("Connect Jira, GitLab or GitHub…")} icon={Plug} onClick={() => openSpaceSettings(space.id)} />
      )}
    </nav>
  );
}

export function SidebarFooter({ unread, waiting, activityOpen, toggleActivity }: {
  unread: number;
  waiting: number;
  activityOpen: boolean;
  toggleActivity: () => void;
}) {
  const badge = [
    waiting > 0 && msg("{{count}} needs you", { count: waiting }),
    unread > 0 && msg("Unread") + ": " + unread,
  ].filter(Boolean).join(" · ");
  const count = waiting || unread;
  return (
    <footer className="ws-footer">
      <NavRow label={msg("Activity inbox")} icon={ActivityIcon} aria-pressed={activityOpen} onClick={toggleActivity}>
        {badge && (
          <span className="ws-nav-count" role="img" aria-label={badge} data-waiting={waiting > 0 || undefined}>
            {count > 99 ? "99+" : count}
          </span>
        )}
      </NavRow>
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
