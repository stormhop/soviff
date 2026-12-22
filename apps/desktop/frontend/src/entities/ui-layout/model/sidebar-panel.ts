import { create } from "zustand";
import { useWorkspaceStore } from "./ui-layout-store";

const panels = ["workspaces", "chats", "activity"] as const;
export type SidebarPanel = (typeof panels)[number];

function readPanel(): SidebarPanel {
  const saved = localStorage.getItem("sidebar.panel");
  return panels.find((panel) => panel === saved) ?? "workspaces";
}

export const useSidebarPanel = create<{ panel: SidebarPanel }>(() => ({ panel: readPanel() }));

export function selectSidebarPanel(panel: SidebarPanel) {
  localStorage.setItem("sidebar.panel", panel);
  useSidebarPanel.setState({ panel });
}

export function openSidebarPanel(panel: SidebarPanel) {
  selectSidebarPanel(panel);
  if (!useWorkspaceStore.getState().sidebarOpen) useWorkspaceStore.getState().setSidebarOpen(true);
}
