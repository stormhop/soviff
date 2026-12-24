import { create } from "zustand";
import { isPageScreen, underlyingRoute, useRouterStore } from "../../../shared/router/hash-router";
import { useWorkspaceStore } from "./ui-layout-store";

export type SidebarPanel = "workspaces" | "activity";

function readPanel(): SidebarPanel {
  return localStorage.getItem("sidebar.panel") === "activity" ? "activity" : "workspaces";
}

const usePanelState = create<{ panel: SidebarPanel; activityOnPage: boolean }>(() => ({
  panel: readPanel(),
  activityOnPage: false,
}));

useRouterStore.subscribe((state, prior) => {
  if (underlyingRoute(state) !== underlyingRoute(prior)) usePanelState.setState({ activityOnPage: false });
});

function pageOpen() {
  return isPageScreen(underlyingRoute(useRouterStore.getState()).screen);
}

export function useSidebarPanel() {
  const page = useRouterStore((s) => isPageScreen(underlyingRoute(s).screen));
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const panel = usePanelState((s) => s.panel);
  const activityOnPage = usePanelState((s) => s.activityOnPage);
  return page
    ? { page, panel: "activity" as const, open: activityOnPage }
    : { page, panel, open: sidebarOpen };
}

export function selectSidebarPanel(panel: SidebarPanel) {
  localStorage.setItem("sidebar.panel", panel);
  usePanelState.setState({ panel });
}

export function openActivity() {
  if (pageOpen()) {
    usePanelState.setState({ activityOnPage: true });
    return;
  }
  selectSidebarPanel("activity");
  if (!useWorkspaceStore.getState().sidebarOpen) useWorkspaceStore.getState().setSidebarOpen(true);
}

export function toggleActivity() {
  if (pageOpen()) usePanelState.setState((state) => ({ activityOnPage: !state.activityOnPage }));
  else openActivity();
}
