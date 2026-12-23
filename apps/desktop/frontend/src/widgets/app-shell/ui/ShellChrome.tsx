import { DockStatusIcon } from "../../status-bar/StatusIcons";
import { msg } from "../../../shared/i18n/use-translate";
import "../../status-bar/StatusSegments";
import {
  findUsageProvider,
  UsageRoster,
} from "../../status-bar/UsageRoster";
import { usageProviderNames } from "../../../shared/api/provider-usage";
import { createContext, useContext, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, PanelBottom, PanelLeft, PanelRight } from "lucide-react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { tasksWindow, useRouterStore } from "../../../shared/router/hash-router";
import { runCommand } from "../../../shared/commands";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../../shared/ui/context-menu";
import { Hint } from "../../../shared/ui/Hint";
import { DropdownMenuItem } from "../../../shared/ui/dropdown-menu";
import { osPlatform } from "../../../app/platform";
import { OwlMark } from "./OwlMark";
import { useStatusSegments } from "./registry";

export function ShellTitlebar({ children }: { children?: ReactNode }) {
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const index = useRouterStore((s) => s.historyIndex);
  const end = useRouterStore((s) => s.historyEnd);
  return (
    <div className="shell-titlebar">
      {sidebarOpen && osPlatform === "win" && <OwlMark />}
      <Hint label={msg("Toggle sidebar")} keys="mod,B">
        <button
          type="button"
          aria-label={msg("Toggle sidebar")}
          aria-expanded={sidebarOpen}
          onClick={() => runCommand("toggle-sidebar")}
        >
          <PanelLeft size={16} />
        </button>
      </Hint>
      {sidebarOpen && <div className="shell-history">
        <Hint label={msg("Go back")}>
          <button type="button" aria-label={msg("Go back")} disabled={index === 0} onClick={() => window.history.back()}>
            <ArrowLeft size={16} />
          </button>
        </Hint>
        <Hint label={msg("Go forward")}>
          <button type="button" aria-label={msg("Go forward")} disabled={index >= end} onClick={() => window.history.forward()}>
            <ArrowRight size={16} />
          </button>
        </Hint>
      </div>}
      {sidebarOpen && children}
    </div>
  );
}

export function DockToggle() {
  const open = useWorkspaceStore((s) => s.dockOpen);
  const label = msg("Toggle right sidebar");
  return (
    <Hint label={label} keys="mod,alt,B">
      <button
        type="button"
        className="dock-toggle"
        aria-label={label}
        aria-expanded={open}
        onClick={(event) => {
          const focused = document.activeElement === event.currentTarget;
          runCommand("toggle-dock");
          if (focused) requestAnimationFrame(() => {
            [...document.querySelectorAll<HTMLElement>(".dock-toggle")]
              .find((button) => button.offsetParent)?.focus({ preventScroll: true });
          });
        }}
      >
        <PanelRight size={16} />
      </button>
    </Hint>
  );
}

export function StatusBarRestore() {
  const hidden = useWorkspaceStore((s) => s.statusBar === "hidden");
  const setMode = useWorkspaceStore((s) => s.setStatusBar);
  if (!hidden || tasksWindow) return null;
  const label = msg("Show status bar");
  return <Hint label={label}>
    <button type="button" className="status-restore" aria-label={label} onClick={() => setMode("pinned")}>
      <PanelBottom size={16} />
    </button>
  </Hint>;
}

export function StatusBarRestoreItem() {
  const hidden = useWorkspaceStore((s) => s.statusBar === "hidden");
  const setMode = useWorkspaceStore((s) => s.setStatusBar);
  if (!hidden) return null;
  return <DropdownMenuItem onSelect={() => setMode("pinned")}>
    <PanelBottom className="size-4" />
    {msg("Show status bar")}
  </DropdownMenuItem>;
}

export const DockBeside = createContext(false);

export function TabBarActions({ dock = true }: { dock?: boolean }) {
  if (useContext(DockBeside)) return null;
  return <div className="tab-bar-actions">{dock && <DockToggle />}</div>;
}

export function DockActions() {
  if (!useContext(DockBeside)) return null;
  return <div className="rs-window-actions"><DockToggle /></div>;
}

function attachStatusScroll(strip: HTMLDivElement | null) {
  if (!strip) return;
  const onWheel = (event: WheelEvent) => {
    if (
      event.ctrlKey ||
      event.shiftKey ||
      Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
      strip.scrollWidth <= strip.clientWidth
    ) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? strip.clientWidth : 1;
    strip.scrollLeft += event.deltaY * unit;
  };
  strip.addEventListener("wheel", onWheel, { passive: false });
  return () => strip.removeEventListener("wheel", onWheel);
}

export function ShellStatusBar() {
  const setMode = useWorkspaceStore((s) => s.setStatusBar);
  const pinLabel = msg("Hide status bar");
  const hidden = useSettingsStore((s) => s.settings.hiddenStatusSegments);
  const { data: providers } = useProvidersQuery();
  const usageEntries = Object.entries(usageProviderNames).filter(([id]) =>
    findUsageProvider(providers, id),
  );
  const hasUsageEntries = usageEntries.length > 0;
  const entries = useStatusSegments()
    .filter((entry) => !hidden?.includes(entry.id))
    .sort((a, b) => a.order - b.order);
  const renderSide = (side: (typeof entries)[number]["side"]) =>
    entries
      .filter((entry) => entry.side === side)
      .map((entry) => <span key={entry.id}>{entry.render()}</span>);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={!hasUsageEntries}>
        <footer
          className="shell-status"
          aria-label={msg("Status bar")}
          aria-keyshortcuts={hasUsageEntries ? "Shift+F10" : undefined}
          tabIndex={hasUsageEntries ? 0 : undefined}
          onKeyDown={(event) => {
            if (!hasUsageEntries || event.target !== event.currentTarget) return;
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            event.preventDefault();
            const { left, top } = event.currentTarget.getBoundingClientRect();
            event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              clientX: left,
              clientY: top,
              button: 2,
            }));
          }}
        >
          <div className="shell-status-limits">
            <UsageRoster providers={providers} />
          </div>
          {renderSide("left")}
          <div className="shell-status-right">
            <div className="shell-status-scroll" ref={attachStatusScroll}>
              <div className="shell-status-segments">{renderSide("right")}</div>
            </div>
            {renderSide("end")}
          </div>
          <Hint label={pinLabel}>
            <button
              type="button"
              className="resource-pin"
              aria-label={pinLabel}
              onClick={() => setMode("hidden")}
            >
              <DockStatusIcon pinned />
            </button>
          </Hint>
        </footer>
      </ContextMenuTrigger>
      {hasUsageEntries && (
        <ContextMenuContent animation="none" aria-label={msg("Status bar usage")}>
          {usageEntries.map(([id, name]) => (
            <ContextMenuCheckboxItem
              key={id}
              checked={!hidden?.includes(id)}
              onCheckedChange={(checked) => {
                const { settings, updateSettings } = useSettingsStore.getState();
                const hiddenStatusSegments = (settings.hiddenStatusSegments ?? []).filter((key) => key !== id);
                void updateSettings({
                  hiddenStatusSegments: checked ? hiddenStatusSegments : [...hiddenStatusSegments, id],
                });
              }}
            >
              <AgentIcon agent={id} className="size-3.5" />
              {name}{msg(" Usage")}</ContextMenuCheckboxItem>
          ))}
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}

export function ShellResources() {
  const hidden = useWorkspaceStore((s) => s.statusBar === "hidden");
  return (
    <div className="shell-resources" hidden={hidden}>
      <ShellStatusBar />
    </div>
  );
}
