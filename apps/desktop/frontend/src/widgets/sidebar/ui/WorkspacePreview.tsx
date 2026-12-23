import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { WorkspaceKind } from "./WorkspaceKind";
import { Fragment } from "react";
import type { Thread } from "../../../entities/session/model/types";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { msg } from "../../../shared/i18n/use-translate";
import { SidebarStatus, sidebarState } from "./SidebarStatus";
import { TooltipContent } from "../../../shared/ui/tooltip";

type PreviewProps = { workspace: Workspace; name: string; threads: Thread[] };

type GitSummary = { base: string; ahead?: number; behind?: number };

export function WorkspacePreview(props: PreviewProps) {
  return (
    <TooltipContent variant="tab-preview" className="ws-preview" side="right" sideOffset={10} collisionPadding={8} showArrow={false}>
      <PreviewDetails {...props} />
    </TooltipContent>
  );
}

function PreviewDetails({ workspace: w, name, threads }: PreviewProps) {
  const projectBase = useProjectsStore(s => s.byId[w.projectId]?.comparisonBaseRef);
  const base = w.comparisonBaseRef || projectBase || (!w.isMain && w.baseRef) || "";
  const { data: stats } = useQuery({
    queryKey: ["workspace-git-summary", w.id, w.path, w.head, base],
    enabled: w.kind !== "folder" && !w.prunable && !w.pathUnavailable,
    queryFn: ({ signal }) => api<GitSummary>("git/workspace-summary", { workspaceId: w.id, base }, signal),
    staleTime: 5000,
  });
  const comparison = stats?.base || base;
  const divergence = stats?.ahead != null && stats.behind != null ? `↑${stats.ahead} ↓${stats.behind}` : "";
  const checks = w.review?.checks;
  const totalChecks = checks ? checks.passed + checks.failed + checks.pending : 0;
  const review = w.review && [
    "#" + w.review.number,
    w.review.state,
    totalChecks && checks ? msg("{{passed}}/{{total}} checks", { passed: checks.passed, total: totalChecks }) : "",
  ].filter(Boolean).join(" · ");
  const rows = [
    ["Folder", w.path],
    ["Branch", w.branch || (w.kind === "worktree" && w.head ? msg("None, at commit {{commit}}", { commit: w.head.slice(0, 7) }) : "")],
    ["Base", w.baseRef],
    ["Comparison", [comparison, divergence || (stats && comparison ? msg("Unavailable") : "")].filter(Boolean).join(" · ")],
    [w.review?.provider === "GitLab" ? "MR" : "PR", review],
    ["Linked items", w.linkedItems?.map(item => item.identifier || item.title || item.number).join(", ")],
    ["Agents", threads.map(t => t.provider).filter(Boolean).join(", ")],
  ];
  return (
    <>
      <div className="flex items-center gap-2">
        <SidebarStatus state={sidebarState(w.status, w.isUnread || threads.some(thread => thread.unread))} />
        <strong className="truncate">{name}</strong>
        <WorkspaceKind workspace={w} />
      </div>
      <dl>{rows.map(([label, value]) => value && label && (
        <Fragment key={label}><dt>{msg(label)}</dt><dd>{value}</dd></Fragment>
      ))}</dl>
    </>
  );
}
