import { GitBranch } from "lucide-react";
import { SidebarStatus, sidebarState } from "../../../widgets/sidebar/ui/SidebarStatus";
import { useRouterStore } from "../../../shared/router/hash-router";

export type JiraLinkedWorkspace = {
 projectId?:string;review?:{provider:string;url:string;number:number;state:string};
  id: string;
  displayName?: string;
  branch?: string;
  path?: string;
  status?: string;
  isUnread?: boolean;
};

export function JiraWorkspaceLinks({ workspaces }: { workspaces: readonly JiraLinkedWorkspace[] }) {
  if (!workspaces.length) return null;
  return (
    <div className="jira-workspace-links">
      {workspaces.map((ws) => (
        <button key={ws.id} type="button" onClick={(event) => {
          event.stopPropagation();
          useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: ws.id });
        }}>
          <GitBranch size={11} />
          <span className="truncate">{ws.displayName || ws.branch || ws.path || ws.id}</span>
          <SidebarStatus state={sidebarState(ws.status ?? "idle", ws.isUnread)} />
        </button>
      ))}
    </div>
  );
}
