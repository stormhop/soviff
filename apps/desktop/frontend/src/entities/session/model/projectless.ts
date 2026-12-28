import { useRouterStore } from "../../../shared/router/hash-router";
import { requestFocus } from "../../../shared/commands/ui-actions";
import { selectSidebarPanel } from "../../ui-layout/model/sidebar-panel";
import type { Thread } from "./types";

export const projectlessDraft = "projectless";

export function isProjectless(thread?: Thread) {
  return !!thread && !thread.workspaceId && thread.repo === "" && !thread.worktree && !thread.archived;
}

export function openProjectless(threadId?: string) {
  useRouterStore.getState().navigate({ screen: "projectless", threadId });
  requestFocus("composer");
}

export function closeProjectless() {
  const router = useRouterStore.getState();
  if (router.route.screen !== "projectless") return;
  selectSidebarPanel("workspaces");
  router.navigate({ screen: "welcome" }, { replace: true });
}
