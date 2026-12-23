import { relativeTime } from "../../shared/lib/relative-time";
import { msg } from "../../shared/i18n/use-translate";
import { ChevronDown, Folder, GitBranch, Home, Moon, Pin } from "lucide-react";
import { useState, type DragEventHandler, type MouseEventHandler } from "react";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { chatDisplayTitle } from "../../entities/provider/model/types";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { agentState, AgentStateDot } from "../../shared/ui/agent-state-dot";
import type { Agent } from "../../shared/api/activity";
import { Hint } from "../../shared/ui/Hint";
import { useProvidersQuery } from "../../shared/api/query-client";
import { WorkspaceMenu } from "../../widgets/sidebar/ui/WorkspaceMenu";
import { displayName } from "../../entities/workspace/model/workspace-name";

const priority = { needs: 5, blocked: 4, failed: 4, working: 3, done: 2, idle: 1 };


export function workspaceBoardTitle(workspace: Workspace, project: Project) {
  if (workspace.isMain && workspace.displayName === project.displayName)
    return [project.displayName, workspace.branch].filter(Boolean).join(" · ");
  return displayName(workspace.displayName);
}

export function WorkspaceBoardCard({
  workspace, project, agents, active, selected, now, open, onClick, onSelect, onEdit, onDragStart, onDragEnd,
}: {
  workspace: Workspace;
  project: Project;
  agents: Agent[];
  active: boolean;
  selected: string[];
  now: number;
  open: (workspaceId: string, threadId?: string) => void;
  onClick: MouseEventHandler<HTMLButtonElement>;
  onSelect: () => void;
  onEdit: () => void;
  onDragStart: DragEventHandler<HTMLElement>;
  onDragEnd: DragEventHandler<HTMLElement>;
}) {
  const [expanded, setExpanded] = useState<boolean>();
  const providers = useProvidersQuery().data ?? [];
  const showAgents = agents.length === 1 || (expanded ?? active);
  const title = workspaceBoardTitle(workspace, project);
  const state = agents.reduce<ReturnType<typeof agentState>>((result, agent) => {
    const next = agent.approvalId ? "needs" : agentState(agent.status);
    return priority[next] > priority[result] ? next : result;
  }, "idle");
  return (
    <WorkspaceMenu workspace={workspace} agents={providers} selected={selected} select={onSelect} edit={onEdit}>
      <article
        className="workspace-board-card"
        data-card={workspace.id}
        data-row-id={workspace.id}
        data-active={active || undefined}
        data-selected={selected.includes(workspace.id) || undefined}
        data-sleeping={workspace.isSleeping || undefined}
        draggable
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
      >
        <button type="button" className="board-card-title" aria-label={msg("Open ") + title + msg(" in ") + project.displayName} onClick={onClick}>
          <span className="board-card-state" aria-hidden={state === "idle" || undefined}>
            {state !== "idle" ? <AgentStateDot status={state} />
              : workspace.isSleeping ? <Moon size={14} />
              : workspace.kind === "folder" ? <Folder size={14} /> : <GitBranch size={14} />}
          </span>
          <Hint label={project.displayName}><span className="inline-flex"><ProjectBadge project={project} /></span></Hint>
          <span className="truncate">{title}</span>
          {workspace.isMain && <Home size={12} className="shrink-0 text-muted-foreground" aria-label={msg("Primary workspace")} />}
          {workspace.isPinned && <Pin size={11} className="ml-auto shrink-0 text-muted-foreground" aria-label={msg("Pinned")} />}
          <time className={workspace.isPinned ? "board-card-age" : "board-card-age ml-auto"} dateTime={workspace.lastActivityAt}>{relativeTime(workspace.lastActivityAt, now)}</time>
        </button>
        {workspace.comment && <p className="board-card-comment">{workspace.comment}</p>}
        {agents.length > 1 && (
          <button type="button" className="board-agents-toggle" aria-expanded={showAgents} onClick={() => setExpanded(!showAgents)}>
            {agents.length}{msg(" agents")}<ChevronDown size={12} className={showAgents ? "" : "-rotate-90"} />
          </button>
        )}
        {showAgents && agents.map((agent) => (
          <button
            key={agent.id}
            type="button"
            className="board-agent-row"
            data-sidebar-chat={agent.id}
            onClick={() => open(workspace.id, agent.id)}
          >
            <AgentStateDot status={agent.approvalId ? "needs" : agent.status} />
            <AgentIcon agent={agent.provider} className="size-3.5 shrink-0" />
            <span className="board-agent-name">{chatDisplayTitle(agent.title)}</span>
            {agent.model && <span className="board-agent-model">{agent.model.split("/").at(-1)}</span>}
            <time className="board-agent-age" dateTime={agent.updatedAt}>{relativeTime(agent.updatedAt, now)}</time>
          </button>
        ))}
      </article>
    </WorkspaceMenu>
  );
}
