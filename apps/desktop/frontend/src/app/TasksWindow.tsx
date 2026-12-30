import { SkeletonPage } from "../shared/ui/skeleton";
import { lazy, Suspense, useEffect } from "react";
import { ProjectAdmission } from "../pages/onboarding/ProjectAdmission";
import { NewWorkspaceDialogs } from "../features/new-workspace/NewWorkspaceDialogs";
import { SpaceDialogHost } from "../features/spaces/SpaceDialogHost";
import { useWorkspaceStore } from "../entities/ui-layout/model/ui-layout-store";
import { HostedReviews } from "../pages/tasks/HostedReviews";
import { SettingsOverlay } from "../pages/settings/ui/SettingsOverlay";
import { openTarget } from "../shared/api/activity";
import { underlyingRoute, useRouterStore } from "../shared/router/hash-router";
import { ToastStack } from "../shared/ui/ToastNotifications";

const Tasks = lazy(() => import("../pages/tasks/Tasks").then((m) => ({ default: m.Tasks })));
const IssuePage = lazy(() => import("../pages/tasks/issue/IssuePage").then((m) => ({ default: m.IssuePage })));

export function TasksWindow() {
  const route = useRouterStore(underlyingRoute);
  const toast = useWorkspaceStore((s) => s.toast);
  useEffect(() => {
    if (route.screen === "tasks" || route.screen === "issue") return;
    if (route.screen === "workspaces" && route.workspaceId)
      openTarget(route.workspaceId, route.tabId ?? (route.threadId && "chat:" + route.threadId));
    useRouterStore.getState().navigate({ screen: "tasks" }, { replace: true });
  }, [route]);
  return (
    <div className="tasks-window">
      <Suspense fallback={<SkeletonPage />}>{route.screen === "issue" ? <IssuePage /> : <Tasks />}</Suspense>
      <SettingsOverlay />
      <ProjectAdmission />
      <NewWorkspaceDialogs />
      <SpaceDialogHost />
      <HostedReviews />
      <ToastStack
        items={toast ? [{ id: "main-toast", text: toast }] : []}
        onDismiss={() => useWorkspaceStore.getState().setToast("")}
      />
    </div>
  );
}
