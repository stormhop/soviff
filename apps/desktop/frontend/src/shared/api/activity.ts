import { nativeWindow } from "../../app/platform";
import { formatHash, tasksWindow } from "../router/hash-router";
import { api } from "./client";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "./query-client";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore, type TaskSource } from "../router/hash-router";
export type Activity = {
  provider?:string;
  id: string;
  workspaceId: string;
  threadId: string;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  readAt: string;
  resolvedAt: string;
  tabId: string;
  service?: TaskSource;
  spaceId?: string;
  accountId?: string;
  projectId?: string;
  context?: string;
  item?: string;
  actor?: string;
  url?: string;
  count?: number;
};
export type Agent = {
  id: string;
  workspaceId: string;
  title: string;
  provider: string;
  model: string;
  status: string;
  updatedAt: string;
  startedAt?: string;
  workingAt?: string;
  preview: string;
  previewKind?: string;
  approvalId: string;
  approvalKind: string;
  approvalCommand?: string;
  children: { id: string; name: string; status: string; threadId?: string; workspaceId?: string }[];
};
export type ActivitySummary = {
  unread: number;
  services: Record<string, Partial<Record<TaskSource, number>>>;
  waiting: Activity[];
  latest?: Activity;
};

export const useActivitySummary = () =>
  useQuery({
    queryKey: ["activity", "summary"],
    queryFn: ({ signal }) => api<ActivitySummary>("activity/summary", {}, signal),
  });

export const useAgents = () =>
  useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api<Agent[]>("dashboard/list"),
  });
export function reportError(error: unknown) {
  useWorkspaceStore.getState().setToast(String(error));
}
export async function changeActivity(
  action: "read" | "unread" | "read-all" | "clear" | "restore",
  items: Activity[] = [],
  anchor?: string,
) {
  const ids = items.map(item => item.id);
  const versions = Object.fromEntries(items.filter(item => item.service).map(item => [item.id, item.createdAt]));
  try {
    await api("activity/change", {action, ids, versions, anchor});
    refreshActivity("activity.updated");
    return true;
  } catch (error) {
    reportError(error);
    return false;
  }
}
export function openTarget(workspaceId: string, tabId?: string) {
  const route = !workspaceId && tabId?.startsWith("chat:")
    ? { screen: "projectless" as const, threadId: tabId.slice(5) }
    : { screen: "workspaces" as const, workspaceId, tabId };
  if (tasksWindow) {
    if (nativeWindow) {
      void api("window/open-target", { workspaceId, id: tabId, threadId: "threadId" in route ? route.threadId : undefined }).catch(reportError);
      return;
    }
    if (window.opener && !window.opener.closed) {
      window.opener.location.hash = formatHash(route);
      window.opener.focus();
      return;
    }
  }
  useRouterStore.getState().navigate(route);
}
const pending = new Set<string>();
let frame = 0;
let dockTimer = 0;
let dashboardTimer = 0;
function scheduleDashboardRefresh() {
  if (dashboardTimer) return;
  dashboardTimer = window.setTimeout(() => {
    dashboardTimer = 0;
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  }, 1000);
}
function scheduleDockRefresh() {
  if (dockTimer) return;
  dockTimer = window.setTimeout(() => {
    dockTimer = 0;
    void queryClient.invalidateQueries({ queryKey: ["orchestration", "dock"] });
  }, 1500);
}
export function refreshActivity(type?: string) {
  if (!type || type === "orchestration.updated") { pending.add("orchestration"); pending.add("dashboard"); }
  if (type && /^(thread\.status|turn\.|approval\.)/.test(type)) pending.add("orchestration");
  else if (type && /^(item\.started|item\.completed|usage\.updated)/.test(type)) scheduleDockRefresh();
  if (
    !type ||
    type.startsWith("activity.") ||
    type === "workspace.removed" ||
    type === "workspace.created"
  )
    pending.add("activity");
  if (
    !type ||
    /^(thread\.|turn\.|approval\.|workspace\.removed)/.test(
      type,
    )
  )
    pending.add("dashboard");
  else if (type === "item.started" || type === "item.completed") scheduleDashboardRefresh();
  if (!pending.size || frame) return;
  frame = requestAnimationFrame(() => {
    for (const key of pending)
      void queryClient.invalidateQueries({ queryKey: [key] });
    pending.clear();
    frame = 0;
  });
}
