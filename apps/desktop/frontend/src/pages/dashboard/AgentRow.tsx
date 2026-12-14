import { ChevronRight, GitBranch, Reply, Square, X } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { chatDisplayTitle } from "../../entities/provider/model/types";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { openTarget, reportError, type Agent } from "../../shared/api/activity";
import { api } from "../../shared/api/client";
import { queryClient } from "../../shared/api/query-client";
import { msg } from "../../shared/i18n/use-translate";
import { useLanguage } from "../../shared/i18n/language";
import { relativeTime } from "../../shared/lib/relative-time";
import { Hint } from "../../shared/ui/Hint";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import { formatTurnDuration } from "../../widgets/native-chat/transcript/lib/agent-cycle";
import { openWorkspace } from "../../widgets/sidebar/ui/WorkspaceMenu";
import { ApprovalButtons } from "../activity/ActivityPage";
import { agentLane } from "./agent-lanes";

export function openAgentChat(workspaceId: string, threadId: string) {
  if (location.search.includes("popout=dashboard")) openTarget(workspaceId, "chat:" + threadId);
  else openWorkspace(workspaceId, threadId);
}

function RunningTime({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <time dateTime={since}>{formatTurnDuration((now - Date.parse(since)) / 1000)}</time>;
}

function StopAgent({ agent, title }: { agent: Agent; title: string }) {
  const [busy, setBusy] = useState(false);
  async function stop() {
    if (busy) return;
    setBusy(true);
    try {
      const confirmed = await confirmAction({
        title: msg("Stop this agent?"),
        description: msg("Stop the current turn in “{{title}}”? The session will stay in your history.", { title }),
        confirmLabel: msg("Stop"),
        destructive: true,
      });
      if (!confirmed) return;
      const current = queryClient.getQueryData<Agent[]>(["dashboard"])?.find((item) => item.id === agent.id);
      if (!current || agentLane(current, Date.now()) !== "Working" || current.startedAt !== agent.startedAt)
        return;
      await api("thread/interrupt", { id: agent.id });
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      className="dashboard-stop"
      disabled={busy}
      onClick={stop}
      aria-label={msg("Stop the agent")}
    >
      <Square size={9} fill="currentColor" />
      <span>{msg("Stop")}</span>
    </button>
  );
}

function AgentChildren({ children }: { children: Agent["children"] }) {
  return (
    <details className="dashboard-children">
      <summary>
        <ChevronRight size={12} />
        {msg("Show {{count}} child agents", {
          count: children.length,
          defaultValue_one: "Show {{count}} child agent",
        })}
      </summary>
      {children.map((child) => {
        const label = child.name + " · " + msg(child.status);
        const { threadId, workspaceId } = child;
        return threadId && workspaceId ? (
          <button key={child.id} onClick={() => openAgentChat(workspaceId, threadId)}>
            {label} <ChevronRight size={12} />
          </button>
        ) : (
          <p key={child.id}>{label}</p>
        );
      })}
    </details>
  );
}

export const AgentRow = memo(function AgentRow({
  agent,
  now,
  dismiss,
}: {
  agent: Agent;
  now: number;
  dismiss: (agent: Agent) => void;
}) {
  useLanguage();
  const workspace = useWorkspacesStore((s) => s.byId[agent.workspaceId]);
  const project = useProjectsStore((s) => s.byId[workspace?.projectId]);
  const lane = agentLane(agent, now);
  const title = chatDisplayTitle(agent.title);
  const branch =
    workspace?.branch || (workspace?.displayName !== project?.displayName ? workspace?.displayName : "");
  const open = () => openAgentChat(agent.workspaceId, agent.id);
  const question = !!agent.approvalId && agent.approvalKind === "question";
  const label = question
    ? msg("Question")
    : agent.approvalId
      ? msg("Approval request")
      : agent.status === "paused"
        ? msg("Paused")
        : agent.status === "stopped"
          ? msg("Stopped")
          : agent.status === "completed"
            ? msg("Done")
            : msg(lane);
  const time = agent.approvalId && agent.startedAt ? agent.startedAt : agent.updatedAt;
  const preview = agent.approvalCommand || agent.preview;
  return (
    <article className="dashboard-card" data-row-id={agent.id} data-state={lane} aria-label={title}>
      <div className="dashboard-session">
        <Hint label={[title, agent.model].filter(Boolean).join(" · ")}>
          <button className="agent-title" onClick={open}>
            <AgentIcon agent={agent.provider} className="size-4 shrink-0" />
            <span>{title}</span>
          </button>
        </Hint>
        {agent.model && <small className="truncate">{agent.model}</small>}
      </div>
      <div className="dashboard-project">
        {project && <ProjectBadge project={project} compact />}
        <span className="truncate">{project?.displayName ?? workspace?.displayName}</span>
        {branch && (
          <small>
            <GitBranch size={11} />
            <span className="truncate">{branch}</span>
          </small>
        )}
      </div>
      <div className="dashboard-progress">
        <div className="dashboard-status">
          <span>{label}</span>
          {lane === "Working" && agent.startedAt ? (
            <RunningTime since={agent.startedAt} />
          ) : (
            <time dateTime={time}>{relativeTime(time, now)}</time>
          )}
        </div>
        {preview && (
          <button
            className="agent-step"
            onClick={open}
            data-code={!!agent.approvalCommand || agent.previewKind === "command" || undefined}
            data-request={!!agent.approvalId || undefined}
          >
            {preview}
          </button>
        )}
        {!!agent.children?.length && <AgentChildren children={agent.children} />}
      </div>
      <div className="dashboard-actions">
        {agent.approvalId &&
          (question ? (
            <button className="dashboard-reply" onClick={open}>
              <Reply size={12} />
              {msg("Reply")}
            </button>
          ) : (
            <ApprovalButtons key={agent.approvalId} id={agent.approvalId} question={false} open={open} />
          ))}
        {lane === "Working" && <StopAgent agent={agent} title={title} />}
        {!question && (
          <Hint label={msg("Hide until the next update")}>
            <button
              className="dashboard-tool dashboard-hide"
              aria-label={msg("Hide") + " " + title}
              onClick={() => dismiss(agent)}
            >
              <X size={14} />
            </button>
          </Hint>
        )}
        <Hint label={msg("Open chat")}>
          <button className="dashboard-tool dashboard-open" aria-label={msg("Open chat")} onClick={open}>
            <ChevronRight size={15} />
          </button>
        </Hint>
      </div>
    </article>
  );
});
