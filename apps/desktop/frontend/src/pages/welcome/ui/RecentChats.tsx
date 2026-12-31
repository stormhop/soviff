import { useMemo, useState } from "react";
import { useThreadList } from "../../../entities/session/model/thread-list";
import type { Thread } from "../../../entities/session/model/types";
import type { Workspace, Project } from "../../../entities/workspace/model/generated-workspace";
import { ChevronRight, CircleHelp, CircleX, Layers } from "lucide-react";
import { taskOf } from "../../../entities/work-task/model/work-tasks";
import { spaceName, useActiveSpace } from "../../../entities/space/model/spaces";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { agentState, AgentStateDot } from "../../../shared/ui/agent-state-dot";
import { relativeTime } from "../../../shared/lib/relative-time";
import { msg } from "../../../shared/i18n/use-translate";
import { openWorkspace } from "../../../widgets/sidebar/ui/WorkspaceMenu";
import "./recent-chats.css";
import { chatStatus } from "../../../entities/session/model/chat-status";

export function selectRecentThreads(
  threads: Thread[],
  workspaces: Record<string, Workspace>,
  projects: Record<string, Project>,
  excludeThreadId?: string,
  projectId?: string,
  spaceId?: string,
) {
  return threads
    .filter((thread) => {
      const workspace = thread.workspaceId ? workspaces[thread.workspaceId] : undefined;
      const project = workspace ? projects[workspace.projectId] : undefined;
      return (
        thread.id !== excludeThreadId &&
        (!projectId || workspace?.projectId === projectId) &&
        (!spaceId || project?.spaceId === spaceId) &&
        thread.workspaceId &&
        workspace &&
        project &&
        !workspace.isArchived &&
        !workspace.prunable &&
        !workspace.pathUnavailable &&
        !project.pathUnavailable &&
        !project.hiddenAt &&
        !thread.archived &&
        !thread.outcome &&
        thread.status !== "idle"
      );
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 4);
}

export function RecentChats({ workspaceId, excludeThreadId }: { workspaceId: string; excludeThreadId?: string }) {
  const [projectOnly, setProjectOnly] = useState(false);
  const space = useActiveSpace();
  const { threads, now } = useThreadList();
  const workspaces = useWorkspacesStore((state) => state.byId);
  const projects = useProjectsStore((state) => state.byId);
  const currentWorkspace = workspaces[workspaceId];
  const rows = useMemo(
    () =>
      selectRecentThreads(
        Object.values(threads),
        workspaces,
        projects,
        excludeThreadId,
        projectOnly ? currentWorkspace?.projectId : undefined,
        projectOnly ? undefined : space?.id,
      ),
    [threads, workspaces, projects, excludeThreadId, projectOnly, currentWorkspace?.projectId, space?.id],
  );

  if (!projectOnly && rows.length === 0) return null;

  return (
    <section className="recent-chats" aria-label={msg("Continue working")}>
      <div className="recent-chats-heading">
        <h2>{msg("Continue working")}</h2>
        <div className="recent-chats-filter" role="group" aria-label={msg("Filter recent chats")}>
          <button type="button" aria-pressed={!projectOnly} onClick={() => setProjectOnly(false)}>
            {space ? spaceName(space) : msg("All projects")}
          </button>
          <button type="button" aria-pressed={projectOnly} onClick={() => setProjectOnly(true)}>
            {currentWorkspace
              ? (projects[currentWorkspace.projectId]?.displayName ?? msg("Current project"))
              : msg("Current project")}
          </button>
        </div>
      </div>
      {rows.length ? (
        rows.map((thread) => {
          const workspace = workspaces[thread.workspaceId!];
          const project = projects[workspace.projectId];
          const branch = thread.branch || workspace.branch;
          const task = taskOf(workspace, projects);
          const waiting = agentState(chatStatus(thread)) === "needs";
          const failed = thread.status === "failed";
          return (
            <button
              className="recent-chat-row"
              key={thread.id}
              type="button"
              onClick={() => openWorkspace(thread.workspaceId!, thread.id)}
            >
              {project.task ? <span className="recent-chat-project-badge grid place-items-center text-muted-foreground"><Layers size={16} /></span>
                : <ProjectBadge project={project} compact sidebar className="recent-chat-project-badge" />}
              <span className="recent-chat-details">
                <span className="recent-chat-name">{chatDisplayTitle(thread.title)}</span>
                <span className="recent-chat-context">
                  {task ? task.displayName : project.displayName}
                  {task && !project.task ? <><span aria-hidden="true"> / </span>{project.displayName}</> : !project.task && branch ? (
                    <>
                      <span aria-hidden="true"> / </span>
                      {branch}
                    </>
                  ) : null}
                </span>
              </span>
              {waiting ? (
                <span className="recent-chat-status is-waiting">
                  <CircleHelp aria-hidden="true" />
                  {msg("Needs you")}
                </span>
              ) : failed ? (
                <span className="recent-chat-status is-failed">
                  <CircleX aria-hidden="true" />
                  {msg("Failed")}
                </span>
              ) : (
                chatStatus(thread) !== "completed" && <AgentStateDot status={chatStatus(thread)} />
              )}
              {thread.hasChanges && (thread.added || thread.deleted) ? (
                <span className="recent-chat-diff">
                  <span>+{thread.added ?? 0}</span>
                  <span>−{thread.deleted ?? 0}</span>
                </span>
              ) : null}
              <time dateTime={thread.updatedAt}>{relativeTime(thread.updatedAt, now)}</time>
              <ChevronRight className="recent-chat-chevron" aria-hidden="true" />
            </button>
          );
        })
      ) : (
        <p className="recent-chats-empty">{msg("No recent chats")}</p>
      )}
    </section>
  );
}
