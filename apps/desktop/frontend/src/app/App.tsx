import { SkeletonPage } from "../shared/ui/skeleton";
import { lazy, Suspense } from "react";
import { useLanguage } from "../shared/i18n/language";
import {useProjectsStore} from "../entities/project/model/projects-store";
import {ProjectAdmission} from "../pages/onboarding/ProjectAdmission";
import {useActivityNavigation} from "../pages/activity/use-activity-navigation";
import { useServicePreview } from "../pages/activity/open-service-event";
import { TaskDialogs } from "../features/work-task/TaskDialogs";
import { CleanupDialogs } from "../features/workspace-cleanup/CleanupDialog";
import { HostedReviews } from "../pages/tasks/HostedReviews";
import { SpaceDialogHost } from "../features/spaces/SpaceDialogHost";
import { NewWorkspaceDialogs } from "../features/new-workspace/NewWorkspaceDialogs";
import { SettingsOverlay } from "../pages/settings/ui/SettingsOverlay";
import { UpdateBanner, useAppUpdateInit } from "../features/app-update/UpdateBanner";
import { WhatsNewDialog } from "../features/app-update/WhatsNewDialog";
import { TasksWindow } from "./TasksWindow";
import { AppProviders } from "./providers/AppProviders";
import { tasksWindow, underlyingRoute, useRouterStore } from "../shared/router/hash-router";
import { useSettingsStore } from "../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../entities/ui-layout/model/ui-layout-store";
import { useWorkspaceColumns } from "./useWorkspaceColumns";
import { useWelcomeColumns } from "../pages/welcome/ui/WelcomePage";
import { CommandPalette } from "../widgets/command-palette/ui/CommandPalette";
import { AppShell } from "../widgets/app-shell/ui/AppShell";
import type { ToastItem } from "../shared/ui/ToastNotifications";

const InboxPage = lazy(() => import("../widgets/sidebar/ui/SidebarActivityInbox").then(m => ({ default: m.InboxPage })));
const Tasks = lazy(() => import("../pages/tasks/Tasks").then(m => ({ default: m.Tasks })));
const IssuePage = lazy(() => import("../pages/tasks/issue/IssuePage").then(m => ({ default: m.IssuePage })));
const ServiceEventDialog = lazy(() => import("../pages/activity/ServiceEventDialog"));

function dismissToast(id: string) {
  const workspace = useWorkspaceStore.getState();
  if (id === "main-toast") workspace.setToast("");
  else workspace.dismissUndoToast(id);
}

function AppRoot() {
  useLanguage();
  const screen = useRouterStore((s) => underlyingRoute(s).screen);
  const frameMode = useSettingsStore((s) => s.settings.frameMode);
  const codeFontSize = useSettingsStore((s) => s.settings.codeFontSize);
  const undoToasts = useWorkspaceStore((s) => s.undoToasts);
  const toast = useWorkspaceStore((s) => s.toast);

  useActivityNavigation();
  const event = useServicePreview((s) => s.event);
  useAppUpdateInit();
  const emptyCatalog=useProjectsStore(s=>s.loaded && s.ids.length===0);
  const { columns: agentColumns, workspace, taskChat } = useWorkspaceColumns();
  const welcomeColumns = useWelcomeColumns(agentColumns[0]);

  const page = screen === "tasks" ? <Tasks /> : screen === "issue" ? <IssuePage /> : screen === "inbox" ? <InboxPage /> : null;
  const columns = page
    ? [...agentColumns, {
        id: screen,
        kind: "main" as const,
        minWidth: screen === "inbox" ? 350 : 480,
        body: <Suspense fallback={<SkeletonPage />}>{page}</Suspense>,
      }, ...(taskChat ? [taskChat] : [])]
    : (screen === "welcome" && !workspace) || (screen === "workspaces" && emptyCatalog) ? welcomeColumns
    : agentColumns;

  const toastItems: ToastItem[] = toast ? [{ id: "main-toast", text: toast }] : [];

  if (tasksWindow) return <TasksWindow />;
  return (
    <AppShell
      columns={columns}
      workspace={workspace}
      frame={frameMode}
      codeFontSize={codeFontSize}
      toasts={[...undoToasts, ...toastItems]}
      onDismissToast={dismissToast}
      overlays={
        <>
          <SettingsOverlay />
          <CommandPalette />
          <ProjectAdmission/><CleanupDialogs /><TaskDialogs /><NewWorkspaceDialogs /><SpaceDialogHost /><HostedReviews/>
          {event && <Suspense fallback={null}><ServiceEventDialog key={event.id} event={event} /></Suspense>}
          <UpdateBanner />
          <WhatsNewDialog />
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
