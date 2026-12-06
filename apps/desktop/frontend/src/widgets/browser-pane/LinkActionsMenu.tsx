import { msg } from "../../shared/i18n/use-translate";
import { Copy, ExternalLink, Settings } from "lucide-react";
import { createPortal } from "react-dom";
import { formatKeys, osPlatform } from "../../app/platform";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { api } from "../../shared/api/client";
import { copyText } from "../../shared/lib/clipboard";
import { useRouterStore } from "../../shared/router/hash-router";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { localAddress, openBrowserTab } from "./navigation";

export type Action = { label: string; run: () => unknown; shortcut?: string; reveal?: boolean };
export type LinkMenu = { destination: string; actions: Action[]; x: number; y: number; source: HTMLElement };

export function webActions(href: string, ws?: string) {
  const settings = useSettingsStore.getState().settings;
  const shortcut = formatKeys(["mod"]);
  const alternate = formatKeys(["shift", "mod"]);
  const system: Action = { label: msg("Open in default browser"), run: () => api("terminal/open-link", { text: href }) };
  const actions: Action[] = [system];
  if (ws) {
    try {
      if (localAddress(new URL(href))) {
        const internal = { label: msg("Open in Hunklo"), run: () => openBrowserTab(ws, href) };
        if (settings.browserRouting === "hunklo") actions.unshift(internal);
        else actions.push(internal);
      }
    } catch {}
  }
  return { destination: href, actions: actions.map((action, i) => ({ ...action, shortcut: i ? alternate : shortcut })) };
}

function run(action: () => unknown) {
  void Promise.resolve().then(action).catch(error => useWorkspaceStore.getState().setToast(String(error)));
}

export function activateLink(event: MouseEvent, source: HTMLElement, target: Pick<LinkMenu,"actions"|"destination">, show: (menu: LinkMenu) => void) {
  const direct = osPlatform === "mac" ? event.metaKey : event.ctrlKey;
  const settings = useSettingsStore.getState().settings;
  const behavior = event.button === 1 ? settings.terminalMiddleClickBehavior : settings.chatLinkClickBehavior;
  const context = event.type === "contextmenu";
  if (!context && (event.button > 1 || (!direct && behavior === "none"))) return;
  event.preventDefault();
  event.stopPropagation();
  if (!context && (direct || behavior === "open")) {
    run(target.actions[direct && event.shiftKey && target.actions.length > 1 ? 1 : 0].run);
    return;
  }
  const rect = source.getBoundingClientRect();
  const pointer = event.detail || context || event.type === "mouseup";
  show({ ...target, source, x: pointer ? event.clientX : rect.left, y: pointer ? event.clientY : rect.bottom });
}

export function LinkActionsMenu({menu, file = false, close}: {menu: LinkMenu; file?: boolean; close: () => void}) {
  return <DropdownMenu open modal={false} onOpenChange={open => { if (!open) close(); }}>
      {createPortal(<DropdownMenuTrigger asChild><span aria-hidden className="pointer-events-none fixed size-0" style={{ left: menu.x, top: menu.y }} /></DropdownMenuTrigger>, document.body)}
      <DropdownMenuContent align="start" collisionPadding={8} className="w-[min(21rem,calc(100vw-16px))]" aria-label={msg("Link actions")}
        onCloseAutoFocus={event => { event.preventDefault(); if (menu.source.isConnected) menu.source.focus({ preventScroll: true }); }}>
        <div className="flex items-center gap-1 px-1.5 py-1 text-muted-foreground">
          <span className="line-clamp-2 min-w-0 flex-1 break-all font-mono text-xs">{menu.destination}</span>
          <DropdownMenuItem aria-label={file ? msg("Copy file path") : msg("Copy URL")} onSelect={() => run(() => copyText(menu.destination))}><Copy className="size-3.5" /></DropdownMenuItem>
          <DropdownMenuItem aria-label={msg("Link settings")} onSelect={() => useRouterStore.getState().navigate({ screen: "settings", settingsSection: "browser", target: "terminal-url-clicks" })}><Settings className="size-3.5" /></DropdownMenuItem>
        </div>
        <DropdownMenuSeparator />
        {menu.actions.map(action => <DropdownMenuItem key={action.label} onSelect={() => run(action.run)}>
          {action.reveal && <ExternalLink className="size-3.5" />}
          {action.label}
          {action.shortcut && <span className="ml-auto flex gap-1 text-xs text-muted-foreground"><kbd className="rounded border px-1">{action.shortcut}</kbd><kbd className="rounded border px-1">{msg("Click")}</kbd></span>}
        </DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>;
}
