import { useLanguage } from "../shared/i18n/language";
import { TitlebarSpacer } from "../widgets/app-shell/ui/ShellChrome";
import {useProjectsStore} from "../entities/project/model/projects-store";
import {ProjectAdmission} from "../pages/onboarding/ProjectAdmission";
import {ActivityPage} from "../pages/activity/ActivityPage";
import {DashboardPage} from "../pages/dashboard/DashboardPage";
import {WorkspaceBoard} from "../pages/dashboard/WorkspaceBoard";
import {useActivityNavigation} from "../pages/activity/use-activity-navigation";
import { CleanupDialogs } from "../features/workspace-cleanup/CleanupDialog";
import { AutomationsPage } from "../pages/automations/AutomationsPage";
import { Tasks } from "../pages/tasks/Tasks";
import { HostedReviews } from "../pages/tasks/HostedReviews";
import { NewWorkspaceDialogs } from "../features/new-workspace/NewWorkspaceDialogs";
import { AppProviders } from "./providers/AppProviders";
import { useRouterStore } from "../shared/router/hash-router";
import { useSettingsStore } from "../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../entities/ui-layout/model/ui-layout-store";
import { useWorkspaceColumns } from "./useWorkspaceColumns";
import { useSettingsPageColumns } from "../pages/settings/ui/SettingsPage";
import { useWelcomeColumns } from "../pages/welcome/ui/WelcomePage";
import { CommandPalette } from "../widgets/command-palette/ui/CommandPalette";
import { AppShell } from "../widgets/app-shell/ui/AppShell";
import type { ToastItem } from "../shared/ui/ToastNotifications";

function dismissToast(id: string) {
  const workspace = useWorkspaceStore.getState();
  if (id === "main-toast") workspace.setToast("");
  else workspace.dismissUndoToast(id);
}

function AppRoot() {
  useLanguage();
  const screen = useRouterStore((s) => s.route.screen);
  const frameMode = useSettingsStore((s) => s.settings.frameMode);
  const codeFontSize = useSettingsStore((s) => s.settings.codeFontSize);
  const undoToasts = useWorkspaceStore((s) => s.undoToasts);
  const toast = useWorkspaceStore((s) => s.toast);
  const workspaceBoardOpen = useWorkspaceStore((s) => s.workspaceBoardOpen);

  useActivityNavigation();
  const dashboardEnabled=useSettingsStore(s=>s.settings.agentDashboard);
  const emptyCatalog=useProjectsStore(s=>s.loaded && s.ids.length===0);
  const settingsColumns = useSettingsPageColumns();
  const agentColumns = useWorkspaceColumns();
  const welcomeColumns = useWelcomeColumns(agentColumns[0]);

  const page = screen === "tasks" ? <Tasks />
    : screen === "automations" ? <AutomationsPage />
    : screen === "activity" ? <ActivityPage />
    : screen === "workspace-board" ? <WorkspaceBoard />
    : screen === "dashboard" ? (dashboardEnabled ? <DashboardPage /> : <WorkspaceBoard />) : null;
  const columns = page
    ? [...agentColumns, { id: screen, kind: "main" as const, toolbar: <>{agentColumns[0]?.open === false && <TitlebarSpacer />}</>, body: page }]
    : screen === "welcome" || (screen === "workspaces" && emptyCatalog) ? welcomeColumns
    : screen === "settings" ? settingsColumns : agentColumns;

  const toastItems: ToastItem[] = toast ? [{ id: "main-toast", text: toast }] : [];

  if(location.search.includes("popout=dashboard")&&screen==="dashboard"&&dashboardEnabled)return <div style={{height:"100vh",display:"flex"}}><DashboardPage/></div>;
  return (
    <AppShell
      columns={columns}
      showPageTitlebarContent={screen !== "settings"}
      frame={frameMode}
      codeFontSize={codeFontSize}
      toasts={[...undoToasts, ...toastItems]}
      onDismissToast={dismissToast}
      mainOverlay={workspaceBoardOpen && <WorkspaceBoard />}
      dismissMainOverlay={() => useWorkspaceStore.getState().setWorkspaceBoardOpen(false)}
      overlays={
        <>
          <CommandPalette />
          <ProjectAdmission/><CleanupDialogs /><NewWorkspaceDialogs /><HostedReviews/>
        </>
      }
    />
  );
}

export function App() {
  return (
    <AppProviders>
      <AppRoot />
    </AppProviders>
  );
}
