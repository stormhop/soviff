import { useQuery } from "@tanstack/react-query";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { ThreadSnapshot } from "../../../entities/session/model/types";
import { ApprovalButtons } from "../../../pages/activity/ActivityPage";
import type { Activity } from "../../../shared/api/activity";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/use-translate";
import { openWorkspace } from "./WorkspaceMenu";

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
