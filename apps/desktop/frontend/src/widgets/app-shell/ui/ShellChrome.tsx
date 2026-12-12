import { msg } from "../../../shared/i18n/use-translate";
import "../../status-bar/StatusSegments";
import {
  findUsageProvider,
  UsageRoster,
  usageProviderNames,
} from "../../status-bar/UsageRoster";
import { ArrowLeft, ArrowRight } from "lucide-react";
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
import { useStatusSegments } from "./registry";

function SidebarToggleIcon({ side }: { side: "left" | "right" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.5" y="3.5" width="13" height="9" rx="2.2" stroke="currentColor" strokeWidth="1.4" />
      <path
        transform={side === "right" ? "translate(16 0) scale(-1 1)" : undefined}
        d="M3.7 3.5H6V12.5H3.7A2.2 2.2 0 0 1 1.5 10.3V5.7A2.2 2.2 0 0 1 3.7 3.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function TitlebarSpacer() {
  return <div className="titlebar-spacer" aria-hidden="true" />;
}

export function ShellTitlebar({ toggle = true }: { toggle?: boolean }) {
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const index = useRouterStore((s) => s.historyIndex);
  const end = useRouterStore((s) => s.historyEnd);
  return (
    <div className="shell-titlebar">
      <Hint label={msg("Soviff")}>
        <img className="shell-app-icon" src="/soviff.png" alt="Soviff" width={16} height={16} draggable={false} />
      </Hint>
      {toggle && (
        <Hint label={msg("Toggle sidebar")} keys="mod,B">
          <button
            type="button"
            aria-label={msg("Toggle sidebar")}
            aria-expanded={sidebarOpen}
            onClick={() => runCommand("toggle-sidebar")}
          >
            <SidebarToggleIcon side="left" />
          </button>
        </Hint>
      )}
      <div className="shell-history">
        <Hint label={msg("Go back")}>
          <button type="button" aria-label={msg("Go back")} disabled={index === 0} onClick={() => window.history.back()}>
            <ArrowLeft size={12} />
          </button>
        </Hint>
        <Hint label={msg("Go forward")}>
          <button type="button" aria-label={msg("Go forward")} disabled={index >= end} onClick={() => window.history.forward()}>
            <ArrowRight size={12} />
          </button>
        </Hint>
      </div>
    </div>
  );
}

export function DockToggle() {
  const open = useWorkspaceStore((s) => s.dockOpen);
  return (
    <Hint label={msg("Toggle right sidebar")} keys="mod,alt,B">
      <button
        type="button"
        className="dock-toggle"
        aria-label={msg("Toggle right sidebar")}
        aria-expanded={open}
        onClick={() => runCommand("toggle-dock")}
      >
        <SidebarToggleIcon side="right" />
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
            <UsageRoster providers={providers} />
            {renderSide("left")}
          </div>
          <div className="shell-status-right">
            <div className="shell-status-scroll" ref={attachStatusScroll}>
              <div className="shell-status-segments">{renderSide("right")}</div>
            </div>
            {renderSide("end")}
          </div>
        </footer>
      </ContextMenuTrigger>
      {hasUsageEntries && (
        <ContextMenuContent aria-label={msg("Status bar usage")}>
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
