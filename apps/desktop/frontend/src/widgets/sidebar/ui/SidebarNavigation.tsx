import { CalendarClock, CircleHelp, Crosshair, Kanban, List, Search, Settings } from "lucide-react";
import { useRouterStore } from "../../../shared/router/hash-router";
import { runCommand, getCommandShortcut } from "../../../shared/commands";
import { formatKeys } from "../../../app/platform";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../../../shared/ui/dropdown-menu";
import { Hint } from "../../../shared/ui/Hint";

export function SidebarNav() {
  const screen = useRouterStore((s) => s.route.screen);
  const navigate = useRouterStore((s) => s.navigate);
  const automations = useSettingsStore((s) => s.settings.showAutomations);
  const style =
    "group flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] font-medium tracking-tight text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8 aria-[current=page]:bg-worktree-sidebar-accent aria-[current=page]:text-worktree-sidebar-foreground";
  return (
    <nav
      aria-label="App navigation"
      className="flex shrink-0 flex-col gap-0.5 border-b border-worktree-sidebar-divider px-2 pt-2 pb-2"
    >
      <button
        aria-label="Search"
        className={style + " bg-worktree-sidebar-foreground/5"}
        onClick={() => runCommand("jump-palette")}
      >
        <Search size={16} />
        <span>Search</span>
        <kbd className="ml-auto hidden group-hover:block group-focus-visible:block">
          {formatKeys(getCommandShortcut("jump-palette") ?? [])}
        </kbd>
      </button>
      <button
        className={style}
        aria-current={screen === "tasks" ? "page" : undefined}
        onClick={() => navigate({ screen: "tasks" })}
      >
        <List size={16} />
        Tasks
      </button>
      {automations && (
        <button
          className={style}
          aria-current={screen === "automations" ? "page" : undefined}
          onClick={() => navigate({ screen: "automations" })}
        >
          <CalendarClock size={16} />
          Automations
        </button>
      )}
    </nav>
  );
}

export function SidebarToolbar({ reveal, canReveal }: { reveal: () => void; canReveal: boolean }) {
  const board = useRouterStore((s) => s.route.screen === "workspace-board");
  const dashboard = useSettingsStore((s) => s.settings.agentDashboard);
  return (
    <footer className="ws-toolbar">
      <Hint label="Settings">
        <button aria-label="Settings" onClick={() => openSettingsScreen("general")}>
          <Settings size={14} />
        </button>
      </Hint>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button aria-label="Help">
            <CircleHelp size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start">
          <DropdownMenuItem onSelect={() => openSettingsScreen("shortcuts")}>
            Keyboard shortcuts
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openSettingsScreen("accounts")}>
            Manage accounts…
          </DropdownMenuItem>
          {dashboard && (
            <DropdownMenuItem onSelect={() => useRouterStore.getState().navigate({ screen: "dashboard" })}>
              Agent dashboard
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="grow" />
      <Hint label="Scroll to current workspace">
        <button aria-label="Scroll to current workspace" disabled={!canReveal} onClick={reveal}>
          <Crosshair size={14} />
        </button>
      </Hint>
      <Hint label="Workspace board">
        <button
          aria-label="Workspace board"
          aria-pressed={board}
          onClick={() =>
            board
              ? useRouterStore.getState().goBack()
              : useRouterStore.getState().navigate({ screen: "workspace-board" })
          }
        >
          <Kanban size={14} />
        </button>
      </Hint>
    </footer>
  );
}
