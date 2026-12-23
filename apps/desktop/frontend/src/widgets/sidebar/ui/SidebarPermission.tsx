import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useShallow } from "zustand/react/shallow";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { ThreadSnapshot } from "../../../entities/session/model/types";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useLayout } from "../../../entities/workspace-layout/model/tabs-store";
import { ApprovalButtons } from "./ApprovalButtons";
import { useActivity, type Activity } from "../../../shared/api/activity";
import { api } from "../../../shared/api/client";
import { useTeamApprovalVisibilityStore } from "../../../shared/api/orchestration";
import { msg } from "../../../shared/i18n/use-translate";
import { openWorkspace } from "./WorkspaceMenu";

export function collectVisibleTeamApprovalIds(
  coordinatorIds: Set<string>,
  visibleByCoordinator: Record<string, string>,
) {
  return new Set(
    [...coordinatorIds]
      .map((coordinatorId) => visibleByCoordinator[coordinatorId])
      .filter((approvalId): approvalId is string => !!approvalId),
  );
}

export function useSidebarPermissions(workspaceId: string) {
  const { data } = useActivity();
  const visibleByCoordinator = useTeamApprovalVisibilityStore((state) => state.visibleByCoordinator);
  const board = useWorkspaceStore((s) => s.workspaceBoardOpen);
  const requests = useMemo(() => data?.filter((item) =>
    (item.kind === "approval" || item.kind === "question") && !item.resolvedAt,
  ) ?? [], [data]);
  const layout = useLayout(board || !requests.length ? "" : workspaceId);
  const visible = useMemo(() => {
    const ids = new Set(layout?.groups.map((group) => group.activeTabId));
    return layout?.tabs.filter((tab) => tab.contentType === "agent-session" && ids.has(tab.id)) ?? [];
  }, [layout]);
  const teamApprovalIds = useMemo(() => {
    const visibleCoordinatorIds = new Set(visible.map((tab) => tab.entityId));
    return collectVisibleTeamApprovalIds(visibleCoordinatorIds, visibleByCoordinator);
  }, [visible, visibleByCoordinator]);
  const inChat = useThreadsStore(useShallow((s) => requests.filter((item) => {
    if (!visible.some((tab) => tab.entityId === item.threadId) || s.threadsById[item.threadId]?.outcome) return false;
    return s.approvalsById[item.id.slice("approval:".length)]?.status === "pending";
  })));
  return useMemo(() => {
    const permissions = new Map<string, Activity[]>();
    const ids: string[] = [];
    const waiting = new Map<string, string>();
    for (const item of requests) {
      if (inChat.includes(item) || teamApprovalIds.has(item.id.slice("approval:".length))) continue;
      waiting.set(item.threadId, item.workspaceId);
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
      waitingWorkspaces: [...waiting.values()],
      visibleRequests: new Set(inChat.map((item) => item.threadId)),
    };
  }, [requests, inChat, teamApprovalIds]);
}

export function SidebarPermissions({ items, agentName }: {
  items?: Activity[];
  agentName: (provider?: string) => string | undefined;
}) {
  if (!items?.length) return null;
  const cards = items.map((item) => (
    <SidebarPermission key={item.id} item={item} agentName={agentName(item.provider)} />
  ));
  if (cards.length === 1) return cards[0];
  return (
    <details className="ws-permission-group" onPointerDown={(e) => e.stopPropagation()}>
      <summary>{msg("Permission requests ({{total}})", { total: cards.length })}</summary>
      {cards}
    </details>
  );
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
  const command = approval?.command || approval?.paths?.join(", ") || item.body || "";
  const commandPreview = command.split("\n", 1)[0].trim();
  const open = () => openWorkspace(item.workspaceId, item.threadId);
  if (approval && approval.status !== "pending") return null;
  return (
    <div className="ws-permission" onPointerDown={event => event.stopPropagation()}>
      <details className="ws-permission-details">
        <summary title={msg("Review request details before deciding")}>
          {msg("Permission requested by {{agent}}", { agent: approval?.agent || agentName || item.provider || item.title })}
          {commandPreview && <code>{commandPreview}</code>}
        </summary>
        <code>{command || msg("No command details were provided")}</code>
        {approval && command ? (
          <ApprovalButtons id={id} question={false} open={open} />
        ) : (
          <button type="button" onClick={open}>{msg("Open chat")}</button>
        )}
      </details>
    </div>
  );
}
