import { MovingPill } from "../../../shared/ui/moving-pill";
import type { ComponentProps, ComponentType } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EyeOff, Plug, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { spaceConnected, spaceName, useActiveSpace } from "../../../entities/space/model/spaces";
import { openSettingsScreen, openSpaceSettings } from "../../../entities/workspace/model/workspace-actions";
import { switchService } from "../../../features/spaces/connect-account";
import { serviceIcons, services, useConnections, useRejected, type Service } from "../../../features/spaces/connections";
import { preloadSettings } from "../../../pages/settings/ui/SettingsOverlay";
import { reportError, type ActivitySummary } from "../../../shared/api/activity";
import { leaveInbox, resetInbox } from "./inbox/model";
import { openActivity } from "../../../entities/ui-layout/model/sidebar-panel";
import "./dock.css";
import { getCommandShortcut } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../shared/router/hash-router";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../../../shared/ui/context-menu";
import { Hint } from "../../../shared/ui/Hint";
import { ActivityIcon, SettingsIcon } from "../../../shared/ui/rail-icons";

function DockButton({ label, command, icon: Icon, count = 0, waiting, host, rejected, ...props }: {
  label: string;
  command?: string;
  icon: ComponentType;
  count?: number;
  waiting?: boolean;
  host?: string;
  rejected?: boolean;
} & ComponentProps<"button">) {
  const shortcuts = useSettingsStore(s => s.settings.shortcutOverrides);
  const keys = !command ? undefined : command in shortcuts ? shortcuts[command][0] : getCommandShortcut(command);
  const badge = count > 0 ? (waiting ? msg("{{count}} needs you", { count }) : msg("Unread") + ": " + count) : "";
  const description = [host, rejected && msg("Token rejected"), badge].filter(Boolean).join(" · ");
  return (
    <Hint label={[label, description].filter(Boolean).join(" · ")} keys={keys?.join(",")}>
      <button type="button" className="ws-nav-row" aria-label={label} aria-description={description || undefined} {...props}>
        <Icon />
        {count > 0 && <span className="dock-count" data-waiting={waiting || undefined} aria-hidden="true">{count > 99 ? "99+" : count}</span>}
        {rejected && <span className="ws-nav-rejected" role="img" aria-label={msg("Token rejected")} />}
      </button>
    </Hint>
  );
}

function ServiceButton({ service, count, shortcut }: { service: Service; count?: number; shortcut: boolean }) {
  const route = useRouterStore(s => s.route);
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
    <DockButton
      label={service}
      command={shortcut ? "open-tasks" : undefined}
      host={host}
      count={count}
      rejected={rejected}
      icon={serviceIcons[service]}
      data-task-source={service.toLowerCase()}
      aria-current={(route.screen === "tasks" || (route.screen === "issue" && route.spaceId === space?.id)) && route.source === service ? "page" : undefined}
      onClick={() => useRouterStore.getState().navigate({ screen: "tasks", source: service })}
    />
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

export function SidebarNav({ summary, waiting }: { summary?: ActivitySummary; waiting: number }) {
  const space = useActiveSpace();
  const route = useRouterStore(s => s.route);
  const connected = services.filter(service => spaceConnected(space, service));
  const saved = localStorage.getItem("soviff.tasks.provider.v1");
  const last = connected.find(service => service === saved) ?? connected[0];
  const counts = space && summary?.services?.[space.id];
  const inbox = route.screen === "inbox";
  return (
    <nav aria-label={msg("App navigation")} className="ws-nav pill-host">
      <DockButton
        label={msg("Activity inbox")}
        command="show-activity"
        icon={ActivityIcon}
        count={waiting || summary?.unread}
        waiting={waiting > 0}
        aria-current={inbox ? "page" : undefined}
        onClick={() => {
          if (inbox) leaveInbox();
          else {
            resetInbox();
            openActivity();
          }
        }}
      />
      {connected.map(service => (
        <ServiceButton key={service} service={service} count={counts?.[service]} shortcut={service === last} />
      ))}
      {space && !connected.length && (
        <DockButton label={msg("Connect Jira, GitLab or GitHub…")} icon={Plug} onClick={() => openSpaceSettings(space.id)} />
      )}
      <DockButton
        label={msg("Settings")}
        command="open-settings"
        icon={SettingsIcon}
        aria-current={route.screen === "settings" ? "page" : undefined}
        onPointerEnter={preloadSettings}
        onFocus={preloadSettings}
        onClick={() => openSettingsScreen("general")}
      />
      <MovingPill selector=':scope > [aria-current="page"]' watch="aria-current" />
    </nav>
  );
}
