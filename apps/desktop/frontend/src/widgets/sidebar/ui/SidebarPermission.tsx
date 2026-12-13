import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useShallow } from "zustand/react/shallow";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { ThreadSnapshot } from "../../../entities/session/model/types";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useLayout } from "../../../entities/workspace-layout/model/tabs-store";
import { ApprovalButtons } from "../../../pages/activity/ActivityPage";
import { useActivity, type Activity } from "../../../shared/api/activity";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import { openWorkspace } from "./WorkspaceMenu";

export function useSidebarPermissions(workspaceId: string) {
  const { data } = useActivity();
  const board = useWorkspaceStore((s) => s.workspaceBoardOpen);
  const requests = useMemo(() => data?.filter((item) =>
    (item.kind === "approval" || item.kind === "question") && !item.resolvedAt,
  ) ?? [], [data]);
  const layout = useLayout(board || !requests.length ? "" : workspaceId);
  const visible = useMemo(() => {
    const ids = new Set(layout?.groups.map((group) => group.activeTabId));
    return layout?.tabs.filter((tab) => tab.contentType === "agent-session" && ids.has(tab.id)) ?? [];
  }, [layout]);
  const inChat = useThreadsStore(useShallow((s) => requests.filter((item) => {
    if (!visible.some((tab) => tab.entityId === item.threadId) || s.threadsById[item.threadId]?.outcome) return false;
    return s.approvalsById[item.id.slice("approval:".length)]?.status === "pending";
  })));
  return useMemo(() => {
    const permissions = new Map<string, Activity[]>();
    const ids: string[] = [];
    const waiting = new Set<string>();
    for (const item of requests) {
      if (inChat.includes(item)) continue;
      waiting.add(item.threadId);
      if (item.kind !== "approval") continue;
      ids.push(item.id);
      const group = permissions.get(item.workspaceId) ?? [];
      group.push(item);
      permissions.set(item.workspaceId, group);
    }
    return {
      permissions,
      permissionKey: ids.join("\n"),
      waiting: waiting.size,
      visibleRequests: new Set(inChat.map((item) => item.threadId)),
    };
  }, [requests, inChat]);
}

export function SidebarPermission({ item, agentName }: { item: Activity; agentName?: string }) {
  const id = item.id.slice("approval:".length);
  const live = useThreadsStore(state => state.approvalsById[id]);
  const details = useQuery({
    queryKey: ["sidebar-permission", item.threadId, id],
    enabled: !live,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const snapshot = await api<ThreadSnapshot>("thread/get", { id: item.threadId }, signal);
      return snapshot.approvals?.find(approval => approval.id === id) ?? null;
    },
  });
  const approval = live ?? details.data;
  if (approval && approval.status !== "pending") return null;
  return (
    <div className="ws-permission" onPointerDown={event => event.stopPropagation()}>
      <span>{msg("Permission requested by {{agent}}", { agent: approval?.agent || agentName || item.provider || item.title })}</span>
      <code>{approval?.command || approval?.paths?.join(", ") || item.body}</code>
      <ApprovalButtons id={id} question={false} open={() => openWorkspace(item.workspaceId, item.threadId)} />
    </div>
  );
}
