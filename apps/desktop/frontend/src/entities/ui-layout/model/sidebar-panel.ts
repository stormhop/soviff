import { create } from "zustand";
import { useWorkspaceStore } from "./ui-layout-store";

export type SidebarPanel = "workspaces" | "activity";

const usePanelState = create<{ panel: SidebarPanel }>(() => ({
  panel: typeof localStorage !== "undefined" && localStorage.getItem("sidebar.panel") === "activity" ? "activity" : "workspaces",
}));

export function useSidebarPanel() {
  const open = useWorkspaceStore((s) => s.sidebarOpen);
  const panel = usePanelState((s) => s.panel);
  return { panel, open };
}

export function selectSidebarPanel(panel: SidebarPanel) {
  if (typeof localStorage !== "undefined") localStorage.setItem("sidebar.panel", panel);
  usePanelState.setState({ panel });
}

export function openActivity() {
  selectSidebarPanel("activity");
  if (!useWorkspaceStore.getState().sidebarOpen) useWorkspaceStore.getState().setSidebarOpen(true);
}

export function toggleActivity() {
  if (usePanelState.getState().panel === "activity" && useWorkspaceStore.getState().sidebarOpen) selectSidebarPanel("workspaces");
  else openActivity();
}
