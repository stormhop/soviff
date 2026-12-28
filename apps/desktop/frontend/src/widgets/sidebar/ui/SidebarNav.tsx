import type { ComponentProps, ComponentType } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Clock3, EyeOff, Plug, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { pausedAccount, spaceConnected, spaceName, useActiveSpace } from "../../../entities/space/model/spaces";
import { openSettingsScreen, openSpaceSettings } from "../../../entities/workspace/model/workspace-actions";
import { switchService } from "../../../features/spaces/connect-account";
import { serviceIcons, services, useConnections, useRejected, type Service } from "../../../features/spaces/connections";
import { preloadSettings } from "../../../pages/settings/ui/SettingsOverlay";
import { formatKeys } from "../../../app/platform";
import { reportError } from "../../../shared/api/activity";
import { leaveInbox, openInboxTab, resetInbox } from "./inbox/model";
import "./inbox/inbox.css";
import { getCommandShortcut } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { underlyingRoute, useRouterStore } from "../../../shared/router/hash-router";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../../shared/ui/context-menu";
import { Hint } from "../../../shared/ui/Hint";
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

export function SidebarFooter({
  unread,
  waiting,
  activityOpen,
  toggleActivity,
}: {
  unread: number;
  waiting: number;
  activityOpen: boolean;
  toggleActivity: () => void;
}) {
  const toggle = () => {
    if (activityOpen) leaveInbox(false);
    else {
      resetInbox();
      toggleActivity();
    }
  };
  return (
    <footer className="ws-footer">
      <div className="inbox-signal inbox-signal-line">
        <NavRow
          label={msg("Inbox")}
          aria-label={msg("Activity inbox")}
          icon={ActivityIcon}
          aria-pressed={activityOpen}
          onClick={toggle}
        />
        {waiting > 0 && (
          <Hint label={msg("{{count}} needs you", { count: waiting })}>
            <button
              type="button"
              className="inbox-wait"
              data-compact={waiting >= 10 || unread >= 10 || undefined}
              aria-label={msg("{{count}} needs you", { count: waiting })}
              onClick={() => openInboxTab("waiting")}
            >
              <Clock3 size={12} />
              {waiting > 99 ? "99+" : waiting}
            </button>
          </Hint>
        )}
        {unread > 0 && (
          <Hint label={msg("Unread") + ": " + unread}>
            <button
              type="button"
              className="inbox-count"
              aria-label={msg("Unread") + ": " + unread}
              onClick={() => openInboxTab("unread")}
            >
              {unread > 99 ? "99+" : unread}
            </button>
          </Hint>
        )}
      </div>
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
