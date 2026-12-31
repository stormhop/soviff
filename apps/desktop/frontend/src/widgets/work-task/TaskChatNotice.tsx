import { CircleAlert, Clock3, Layers } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { chatDisplayTitle } from "../../entities/provider/model/types";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { memberState, taskFolder, useTask, useTaskMembers } from "../../entities/work-task/model/work-tasks";
import { startTaskChat } from "../../shared/api/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { reportError } from "../sidebar/ui/WorkspaceMenu";
import { TaskSetup } from "./TaskSetup";
import "./task-view.css";

const working = new Set(["running", "starting", "waiting_approval"]);

export function TaskChatNotice({ workspaceId, threadId }: { workspaceId: string; threadId: string }) {
  const task = useTask(workspaceId);
  const members = useTaskMembers(task?.id);
  const projects = useProjectsStore((state) => state.byId);
  const folder = task && taskFolder(task.id)?.id;
  const shared = folder === workspaceId;
  const rivals = task ? (shared ? members.map((member) => member.id) : [folder]) : [];
  const rival = useThreadsStore(useShallow((state) => {
    const chat = Object.values(state.threadsById).find((thread) =>
      thread.id !== threadId && !thread.archived && rivals.includes(thread.workspaceId) && working.has(thread.status));
    return chat && { title: chat.title };
  }));
  const waiting = useThreadsStore((state) => {
    const thread = state.threadsById[threadId];
    return !!thread?.queuePaused && thread.queuePauseReason === "task" && !!state.queueByThread[threadId]?.length;
  });
  if (!task) return null;
  const names = members.map((member) => projects[member.projectId]?.displayName).filter(Boolean).join(", ");
  const usable = members.length > 0 && members.every((member) => member.head && member.setupState !== "creating" && memberState(member) !== "missing");
  return (
    <div className="task-chat-notice">
      {shared && <TaskSetup taskId={task.id} />}
      {rival ? (
        <p data-warning role="status"><CircleAlert size={13} /><span className="truncate">{msg("“{{title}}” is changing the same files right now", { title: chatDisplayTitle(rival.title) })}</span></p>
      ) : shared && waiting ? (
        <p role="status">
          <Clock3 size={13} />
          <span className="flex-1 truncate">{msg("The agent starts when the repositories are ready")}</span>
          {usable && <Button size="xs" variant="ghost" onClick={() => void startTaskChat(task.id).catch(reportError)}>{msg("Start now")}</Button>}
        </p>
      ) : shared && (
        <p><Layers size={13} /><span className="truncate">{names ? msg("The agent sees {{list}}", { list: names }) : msg("Add a repository to this task")}</span></p>
      )}
    </div>
  );
}
