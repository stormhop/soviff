import { useState } from "react";
import { Check, CircleAlert, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { memberState, useTaskMembers } from "../../entities/work-task/model/work-tasks";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { api } from "../../shared/api/client";
import { detachTaskMember, taskError } from "../../shared/api/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import "./task-view.css";


export function memberMessage(workspace: Workspace) {
  switch (memberState(workspace)) {
    case "creating": return workspace.setupState === "creating" ? msg("Creating the worktree…") : msg("Running setup…");
    case "waiting": return msg("Setup needs your approval");
    case "failed": return workspace.setupError ? msg(workspace.setupError) : msg("Could not create the worktree");
    case "missing": return msg("Folder unavailable");
    default: return "";
  }
}

export function MemberActions({ taskId, workspace, project }: { taskId: string; workspace: Workspace; project: Project }) {
  const [busy, setBusy] = useState(false);
  const state = memberState(workspace);
  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    void action().catch((error) => toast.error(taskError(error))).finally(() => setBusy(false));
  };
  return (
    <>
      {state === "failed" && !!workspace.setupLog && (
        <Button size="xs" variant="outline" disabled={busy} onClick={() => run(() => api("workspace/setup/retry", { projectId: project.id, id: workspace.id }))}>{msg("Retry")}</Button>
      )}
      {(state === "failed" || state === "missing") && (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => run(() => detachTaskMember(taskId, workspace.id))}>{msg("Continue without it")}</Button>
      )}
    </>
  );
}

export function TaskSetup({ taskId }: { taskId: string }) {
  const projects = useProjectsStore((state) => state.byId);
  const members = useTaskMembers(taskId);
  if (members.every((member) => memberState(member) === "ready")) return null;
  return (
    <div className="task-setup" role="group" aria-label={msg("Preparing repositories")}>
      {members.map((member) => {
        const project = projects[member.projectId];
        const state = memberState(member);
        if (!project) return null;
        return (
          <div key={member.id} data-setup-state={state}>
            <ProjectBadge project={project} sidebar />
            <b>{project.displayName}</b>
            <span className="task-setup-message" data-error={state === "failed" || state === "missing" || undefined}>{memberMessage(member)}</span>
            {state === "ready" ? <Check size={14} className="mr-1.5 text-status-success" aria-label={msg("Ready")} />
              : state === "creating" ? <Loader2 size={14} className="mr-1.5 animate-spin" aria-hidden="true" />
              : state === "failed" ? <CircleAlert size={14} className="text-destructive" aria-hidden="true" /> : null}
            <MemberActions taskId={taskId} workspace={member} project={project} />
          </div>
        );
      })}
    </div>
  );
}
