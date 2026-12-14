import { DockStatusIcon } from "../../status-bar/StatusIcons";
import { msg } from "../../../shared/i18n/use-translate";
import "../../status-bar/StatusSegments";
import {
  findUsageProvider,
  UsageRoster,
} from "../../status-bar/UsageRoster";
import { usageProviderNames } from "../../../shared/api/provider-usage";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, PanelLeft, PanelRight } from "lucide-react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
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
import { WorkspaceUsagePanel } from "../../status-bar/WorkspaceUsage";
import { useStatusSegments } from "./registry";

export function ShellTitlebar({ children }: { children?: ReactNode }) {
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const index = useRouterStore((s) => s.historyIndex);
  const end = useRouterStore((s) => s.historyEnd);
  return (
    <div className="shell-titlebar">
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
            <ArrowLeft size={14} />
          </button>
        </Hint>
        <Hint label={msg("Go forward")}>
          <button type="button" aria-label={msg("Go forward")} disabled={index >= end} onClick={() => window.history.forward()}>
            <ArrowRight size={14} />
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
        onClick={() => runCommand("toggle-dock")}
      >
        <PanelRight size={16} />
      </button>
    </Hint>
  );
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
  const mode = useWorkspaceStore((s) => s.statusBar);
  const setMode = useWorkspaceStore((s) => s.setStatusBar);
  const pinned = mode === "pinned";
  const pinLabel = pinned ? msg("Hide status bar") : msg("Pin status bar");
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
          <div className="shell-status-usage">
            <UsageRoster providers={providers} compact={!pinned} />
            {renderSide("left")}
          </div>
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
              onClick={() => setMode(pinned ? "hidden" : "pinned")}
            >
              <DockStatusIcon pinned={pinned} />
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
  const panel = useRef<HTMLDivElement>(null);
  const route = useRouterStore((s) => s.route.screen);
  const mode = useWorkspaceStore((s) => s.statusBar);
  const setMode = useWorkspaceStore((s) => s.setStatusBar);
  const floating = mode === "popup";
  useLayoutEffect(() => {
    if (!floating) return;
    const root = panel.current!;
    const trigger = document.querySelector<HTMLElement>("[aria-controls='workspace-resources']");
    const anchor = trigger?.parentElement;
    if (!trigger || !anchor) {
      setMode("hidden");
      return;
    }
    const position = () => {
      const bounds = anchor.getBoundingClientRect();
      root.style.top = bounds.bottom + 6 + "px";
      root.style.left = Math.max(8, Math.min(bounds.right, window.innerWidth - 8) - root.offsetWidth) + "px";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(anchor);
    observer.observe(anchor.parentElement!);
    window.addEventListener("resize", position);
    const dismiss = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".hk-window") && !root.contains(target) && !anchor.contains(target))
        setMode("hidden");
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("[role=menu], [role=dialog], [role=alertdialog]")) return;
      event.preventDefault();
      event.stopPropagation();
      setMode("hidden");
      trigger.focus({ preventScroll: true });
    };
    root.querySelector<HTMLElement>(".resource-heading button[aria-pressed=true]")?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    window.addEventListener("keydown", escape, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
      window.removeEventListener("keydown", escape, true);
    };
  }, [floating, setMode]);
  useEffect(() => {
    if (useWorkspaceStore.getState().statusBar === "popup") setMode("hidden");
  }, [route, setMode]);
  return (
    <div
      ref={panel}
      id="workspace-resources"
      className="shell-resources"
      role={floating ? "region" : undefined}
      aria-label={floating ? msg("Limits and resources") : undefined}
      data-floating={floating || undefined}
      hidden={mode === "hidden"}
    >
      {floating && <WorkspaceUsagePanel />}
      <ShellStatusBar />
    </div>
  );
}
