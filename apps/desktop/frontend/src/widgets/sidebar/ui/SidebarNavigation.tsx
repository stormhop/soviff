import { msg } from "../../../shared/i18n/use-translate";
import {
  Activity,
  Bell,
  Bot,
  CircleHelp,
  Crosshair,
  ExternalLink,
  Github,
  House,
  Kanban,
  Keyboard,
  List,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Settings,
  TrendingUp,
} from "lucide-react";
import { useRouterStore } from "../../../shared/router/hash-router";
import { runCommand, getCommandShortcut } from "../../../shared/commands";
import { formatKeys, nativeWindow } from "../../../app/platform";
import { api } from "../../../shared/api/client";
import { openSettingsScreen, showRightPanel } from "../../../entities/workspace/model/workspace-actions";
import { useProjectIds } from "../../../entities/project/model/projects-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import {
  countCompletedOnboardingSteps,
  openOnboardingWizard,
} from "../../../pages/onboarding/Onboarding";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../../shared/ui/dropdown-menu";
import { Hint } from "../../../shared/ui/Hint";

const githubRepositoryUrl = "https://github.com/stormhop/soviff";
const githubReleasesUrl = "https://github.com/stormhop/soviff/releases";

function openExternalUrl(url: string) {
  if (nativeWindow) {
    void api("terminal/open-link", { text: url }).catch((error) =>
      useWorkspaceStore.getState().setToast(String(error)),
    );
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

async function restartSoviff() {
  try {
    const result = await api<{ restarted?: boolean }>("app/restart", {});
    if (!result?.restarted) {
      window.location.reload();
    }
  } catch (error) {
    useWorkspaceStore.getState().setToast(String(error));
  }
}

function MilestoneRing({ completed, total }: { completed: number; total: number }) {
  const ratio = total > 0 ? Math.max(0, Math.min(1, completed / total)) : 0;
  const radius = 5.5;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg
      className="ml-auto size-3.5 shrink-0 -rotate-90 text-muted-foreground"
      viewBox="0 0 14 14"
      aria-hidden="true"
    >
      <circle
        cx="7"
        cy="7"
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="1.5"
      />
      {ratio > 0 && (
        <circle
          cx="7"
          cy="7"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
        />
      )}
    </svg>
  );
}

export function SidebarNav({ unread, workspaceId }: { unread: number; workspaceId?: string }) {
  const screen = useRouterStore((s) => s.route.screen);
  const navigate = useRouterStore((s) => s.navigate);
  return (
    <nav aria-label={msg("App navigation")} className="ws-nav">
      <button aria-label={msg("Search")} className="ws-find" onClick={() => runCommand("jump-palette")}>
        <Search size={15} />
        <span>{msg("Jump to anything")}</span>
        <kbd>{formatKeys(getCommandShortcut("jump-palette") ?? [])}</kbd>
      </button>
      <button aria-current={screen === "activity" ? "page" : undefined} onClick={() => navigate({ screen: "activity" })}>
        <Bell size={15} />{msg("Activity")}
        {unread > 0 && <span className="ws-nav-count">{unread}</span>}
      </button>
      <button aria-current={screen === "tasks" ? "page" : undefined} onClick={() => navigate({ screen: "tasks" })}>
        <List size={15} />{msg("Tasks")}
      </button>
      <button disabled={!workspaceId} onClick={() => {
        if (screen !== "workspaces") navigate({ screen: "workspaces", workspaceId });
        showRightPanel("Sessions");
      }}>
        <Bot size={15} />{msg("Agents")}
      </button>
    </nav>
  );
}

export function SidebarToolbar({ reveal, revealUnavailable, create }: {
  reveal: () => void;
  revealUnavailable?: string;
  create?: () => void;
}) {
  const dashboardEnabled = useSettingsStore(s => s.settings.agentDashboard);
  const boardPage = useRouterStore((s) => s.route.screen === "workspace-board");
  const boardOpen = useWorkspaceStore((s) => s.workspaceBoardOpen) || boardPage;
  const onboarding = useSettingsStore((s) => s.settings.onboarding);
  const hasProject = useProjectIds().length > 0;
  const completedSteps = countCompletedOnboardingSteps(onboarding, hasProject);
  return (
    <footer className="ws-toolbar">
      <Hint label={msg("Settings")}>
        <button aria-label={msg("Settings")} onClick={() => openSettingsScreen("general")}>
          <Settings size={14} />
        </button>
      </Hint>
      <DropdownMenu>
        <Hint label={msg("Help")}>
          <DropdownMenuTrigger asChild>
            <button aria-label={msg("Help")}>
              <CircleHelp size={14} />
            </button>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent side="top" align="start" className="w-56">
          <DropdownMenuItem onSelect={() => openSettingsScreen("shortcuts")}>
            <Keyboard />
            <span>{msg("Keyboard shortcuts")}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openSettingsScreen("onboarding")}>
            <TrendingUp />
            <span>{msg("Milestones")}</span>
            <MilestoneRing completed={completedSteps} total={5} />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void openOnboardingWizard()}>
            <House />
            <span>{msg("Initial setup")}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openExternalUrl(githubRepositoryUrl)}>
            <Github />
            <span>{msg("GitHub")}</span>
            <ExternalLink className="ml-auto size-3.5 text-muted-foreground" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => openExternalUrl(githubReleasesUrl)}>
            <RefreshCw />
            <span>{msg("Check for updates")}</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void restartSoviff()}>
            <RotateCw />
            <span>{msg("Restart Soviff")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="grow" />
      <Hint label={revealUnavailable ?? msg("Reveal current")}>
        <button
          aria-label={msg("Reveal current")}
          aria-disabled={Boolean(revealUnavailable)}
          onClick={reveal}
        >
          <Crosshair size={14} />
        </button>
      </Hint>
      {dashboardEnabled && <Hint label={msg("Agent dashboard")}>
        <button aria-label={msg("Agent dashboard")} onClick={() => runCommand("toggle-agent-dashboard")}>
          <Activity size={14} />
        </button>
      </Hint>}
      <Hint label={boardOpen ? msg("Close workspace board") : msg("Workspace board")}>
        <button
          aria-label={msg("Workspace board")}
          aria-pressed={boardOpen}
          onClick={() => runCommand("toggle-workspace-board")}
        >
          <Kanban size={14} />
        </button>
      </Hint>
      {create && <button className="ws-create" aria-label={msg("Create workspace")} onClick={create}>
        <Plus size={13} />{msg("Create")}
      </button>}
    </footer>
  );
}
