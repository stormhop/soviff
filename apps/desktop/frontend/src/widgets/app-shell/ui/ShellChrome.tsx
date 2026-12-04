import "../../status-bar/StatusSegments";
import { UsageRoster } from "../../status-bar/UsageRoster";
import { ArrowLeft, ArrowRight, PanelLeft, PanelRight } from "lucide-react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { runCommand } from "../../../shared/commands";
import { Hint } from "../../../shared/ui/Hint";
import { useStatusSegments } from "./registry";

export function ShellTitlebar({ toggle = true }: { toggle?: boolean }) {
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const index = useRouterStore((s) => s.historyIndex);
  const end = useRouterStore((s) => s.historyEnd);
  return (
    <div className="shell-titlebar">
      <span className="shell-app-name">Hunklo</span>
      {toggle && (
        <Hint label="Toggle sidebar" keys="mod,B">
          <button
            aria-label="Toggle sidebar"
            aria-expanded={sidebarOpen}
            onClick={() => runCommand("toggle-sidebar")}
          >
            <PanelLeft size={16} />
          </button>
        </Hint>
      )}
      <div className="shell-history">
        <Hint label="Go back">
          <button aria-label="Go back" disabled={index === 0} onClick={() => window.history.back()}>
            <ArrowLeft size={12} />
          </button>
        </Hint>
        <Hint label="Go forward">
          <button aria-label="Go forward" disabled={index >= end} onClick={() => window.history.forward()}>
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
    <Hint label="Toggle right sidebar" keys="mod,alt,B">
      <button
        className="dock-toggle"
        aria-label="Toggle right sidebar"
        aria-expanded={open}
        onClick={() => runCommand("toggle-dock")}
      >
        <PanelRight size={16} />
      </button>
    </Hint>
  );
}

export function ShellStatusBar() {
  const hidden = useSettingsStore((s) => s.settings.hiddenStatusSegments);
  const entries = useStatusSegments().filter((e) => !hidden?.includes(e.id));
  return (
    <footer className="shell-status" aria-label="Status bar">
      {(["left", "right"] as const).map((side) => (
        <div key={side}>
          {side === "left" && <UsageRoster />}
          {entries
            .filter((entry) => entry.side === side)
            .sort((a, b) => a.order - b.order)
            .map((entry) => (
              <span key={entry.id}>{entry.render()}</span>
            ))}

        </div>
      ))}
    </footer>
  );
}
