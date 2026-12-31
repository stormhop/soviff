import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { memberUsable, useTaskMembers } from "../../entities/work-task/model/work-tasks";
import type { Project } from "../../entities/workspace/model/generated-workspace";
import { invalidateRepoQueries } from "../../shared/api/query-client";
import { taskError } from "../../shared/api/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Checkbox } from "../../shared/ui/checkbox";
import { Field } from "../../shared/ui/field";
import { Textarea } from "../../shared/ui/input";
import { planPublish, publishable, publishRepository } from "./publish";
import { closeTaskDialog } from "./task-dialogs";
import { TaskDialogFrame, useUnsaved } from "./TaskDialogFrame";

export function PublishTask({ task }: { task: Project }) {
  const projects = useProjectsStore((state) => state.byId);
  const members = useTaskMembers(task.id);
  const usable = members.filter(memberUsable);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [sending, setSending] = useState("");
  const [busy, setBusy] = useState(false);
  const key = task.task?.issueKey;
  const [message, setMessage] = useState(key && !task.displayName.includes(key) ? key + " " + task.displayName : task.displayName);
  const plans = useQuery({
    queryKey: ["task-publish", ...usable.map((member) => member.id)],
    queryFn: ({ signal }) => Promise.all(usable.map((member) => planPublish(member, signal))),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: !busy,
  });
  const rows = new Map((plans.data ?? []).map((plan) => [plan.id, plan]));
  const chosen = usable.filter((member) => publishable(rows.get(member.id)) && !skipped.has(member.id));
  const commits = chosen.some((member) => rows.get(member.id)!.files > 0);
  const unsaved = useUnsaved(chosen.map((member) => member.id));
  const ready = chosen.length > 0 && !plans.isFetching && !unsaved && (!commits || !!message.trim());

  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setFailures({});
    const failed: Record<string, string> = {};
    for (const member of chosen) {
      setSending(member.id);
      try {
        await publishRepository(member, rows.get(member.id)!, message.trim());
      } catch (error) {
        failed[member.id] = taskError(error);
      }
      void invalidateRepoQueries(member.path);
    }
    setSending("");
    if (!Object.keys(failed).length) {
      toast.success(msg("Pushed repositories: {{count}}", { count: chosen.length }));
      closeTaskDialog();
      return;
    }
    setFailures(failed);
    await plans.refetch();
    setBusy(false);
  }

  return (
    <TaskDialogFrame
      title={msg("Commit and push the task")}
      description={msg("Soviff commits all changes, new files included, and pushes the branch of each repository.")}
      busy={busy}
      error={Object.keys(failures).length ? msg("Some repositories were not pushed. The others are already on the server.") : ""}
      size="list"
      cancel={false}
      onSubmit={() => void submit()}
      footer={<Button type="submit" disabled={busy || !ready}>{busy ? msg("Pushing…") : msg("Push: {{count}}", { count: chosen.length })}</Button>}
    >
      <div className="task-rows">
        {members.map((member) => {
          const project = projects[member.projectId];
          const plan = rows.get(member.id);
          const available = publishable(plan);
          const failure = failures[member.id];
          return (
            <label key={member.id} className="task-line" data-publish={member.id}>
              <Checkbox checked={available && !skipped.has(member.id)} disabled={busy || !available} onCheckedChange={(value) => setSkipped((previous) => {
                const next = new Set(previous);
                if (value === true) next.delete(member.id);
                else next.add(member.id);
                return next;
              })} />
              {project && <ProjectBadge project={project} sidebar />}
              <b>{project?.displayName ?? member.displayName}</b>
              <span className="task-line-end" data-loss={!!failure || !!plan?.reason || undefined}>
                {sending === member.id ? <Loader2 size={13} className="animate-spin" aria-label={msg("Pushing…")} />
                  : failure ? msg("not pushed")
                  : !memberUsable(member) ? msg("Folder unavailable")
                  : !plan ? msg("Checking…")
                  : plan.reason ? msg(plan.reason)
                  : !available ? msg("nothing to push")
                  : [
                      plan.files ? msg("uncommitted: {{files}}", { files: msg("{{count}} files", { count: plan.files, defaultValue_one: "{{count}} file" }) }) : "",
                      plan.commits ? msg("unpushed commits: {{count}}", { count: plan.commits }) : "",
                    ].filter(Boolean).join(", ")}
              </span>
              {failure && <span role="alert" className="task-line-failure">{failure}</span>}
            </label>
          );
        })}
      </div>
      <Field label={msg("Commit message")}>
        <Textarea rows={2} disabled={busy || !commits} value={message} onChange={(event) => setMessage(event.target.value)} />
      </Field>
      {unsaved && <p role="alert" className="text-xs text-destructive">{msg("Unsaved editor buffer")}</p>}
    </TaskDialogFrame>
  );
}
