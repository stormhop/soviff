import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { projectSpaceId, useSpaces } from "../../entities/space/model/spaces";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { memberUsable, useTaskMembers } from "../../entities/work-task/model/work-tasks";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { apply, currentLayout, loadLayout, makeChatTab } from "../../entities/workspace-layout/model/tabs-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { api } from "../../shared/api/client";
import { invalidateRepoQueries } from "../../shared/api/query-client";
import { updateProject } from "../../shared/api/workspaces";
import { addTaskMembers, deleteTask, openLocally, previewLocal, restoreTask, taskError, type BranchAction } from "../../shared/api/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Checkbox } from "../../shared/ui/checkbox";
import { Input } from "../../shared/ui/input";
import { Radio } from "../../shared/ui/radio";
import { useRouterStore } from "../../shared/router/hash-router";
import type { Plan, Row } from "../workspace-cleanup/cleanup";
import { connectChoices } from "./create-task";
import { PublishTask } from "./PublishTask";
import { TaskBranches } from "./TaskBranches";
import { TaskDialogFrame, useUnsaved } from "./TaskDialogFrame";
import { emptyNames, rememberBases, type TaskNames } from "./task-names";
import { useTaskSetup } from "./use-task-setup";
import type { Choice } from "./selection";
import { closeTaskDialog, useTaskDialog } from "./task-dialogs";
import { TaskRepositoryPicker } from "./TaskRepositoryPicker";
import "./work-task.css";

const files = (count: number) => msg("{{count}} files", { count, defaultValue_one: "{{count}} file" });

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      closeTaskDialog();
    } catch (failure) {
      setError(taskError(failure));
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function AddRepositories({ task }: { task: Project }) {
  const members = useTaskMembers(task.id);
  const spaces = useSpaces();
  const [choices, setChoices] = useState<Choice[]>([]);
  const [progress, setProgress] = useState("");
  const { busy, error, run } = useAction();
  const taken = useMemo(() => new Set(members.map((member) => member.projectId)), [members]);
  const spaceId = projectSpaceId(task, spaces);
  const [names, setNames] = useState<TaskNames>({ ...emptyNames, base: task.task?.baseRef });
  const setup = useTaskSetup({ names, choices, spaceId, taskId: task.id });
  return (
    <TaskDialogFrame
      title={msg("Add repositories to the task")}
      busy={busy}
      error={error}
      cancel={false}
      onSubmit={() => {
        if (choices.length) void run(async () => {
          const connected = await connectChoices(choices, names, spaceId, setProgress);
          setProgress("");
          await addTaskMembers(task.id, names.branch.trim(), connected);
          rememberBases(connected);
        });
      }}
      footer={<Button type="submit" disabled={busy || !choices.length}>{busy ? msg("Adding…") : msg("Add")}</Button>}
    >
      <TaskRepositoryPicker choices={choices} onChange={setChoices} spaceId={spaceId} taken={taken} names={names} onNames={setNames} setup={setup} disabled={busy} />
      <TaskBranches names={names} onChange={setNames} choices={choices} setup={setup} disabled={busy} />
      <p className="task-summary" role="status">
        {progress ? msg("Connecting {{name}}…", { name: progress }) : msg("Each repository gets a new worktree on the task branch.")}
      </p>
    </TaskDialogFrame>
  );
}

function RenameTask({ task }: { task: Project }) {
  const [name, setName] = useState(task.displayName);
  const { busy, error, run } = useAction();
  const value = name.trim();
  return (
    <TaskDialogFrame
      title={msg("Rename task")}
      busy={busy}
      error={error}
      cancel={false}
      onSubmit={() => { if (value) void run(() => updateProject(task.id, { displayName: value.slice(0, 120) })); }}
      footer={<Button type="submit" disabled={busy || !value}>{msg("Save")}</Button>}
    >
      <Input autoFocus aria-label={msg("Task name")} value={name} maxLength={120} onFocus={(event) => event.target.select()} onChange={(event) => setName(event.target.value)} />
    </TaskDialogFrame>
  );
}

function useRemoval(ids: string[], enabled: boolean) {
  return useQuery({
    queryKey: ["removal", ids, "task"],
    queryFn: ({ signal }) => api<Plan>("workspace/delete/preview", { ids }, signal),
    enabled: enabled && ids.length > 0,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export function removalLosses(row: Row, dropBranch: boolean) {
  return [
    row.changes?.length ? msg("uncommitted: {{files}}", { files: files(row.changes.length) }) : "",
    row.ignored?.length ? msg("local-only: {{files}}", { files: files(row.ignored.length) }) : "",
    dropBranch && row.ahead ? msg("unpushed commits: {{count}}", { count: row.ahead }) : "",
    row.unknown ? msg(row.unknown) : "",
  ].filter(Boolean);
}

const needsForce = (row: Row) => !!row.changes?.length || !!row.submodules?.length || !!row.unknown;

function Loss({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex items-start gap-2 text-ui text-destructive">
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <span>{children}</span>
    </label>
  );
}

function DeleteTask({ task, finish = false }: { task: Project; finish?: boolean }) {
  const members = useTaskMembers(task.id);
  const projects = useProjectsStore((state) => state.byId);
  const existing = members.filter((member) => member.head);
  const [all, setAll] = useState(finish && existing.length > 0);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [dropBranches, setDropBranches] = useState(true);
  const [accepted, setAccepted] = useState("");
  const { busy, error, run } = useAction();
  const chosen = existing.filter((member) => !skipped.has(member.id));
  const ids = all ? chosen.map((member) => member.id) : [];
  const plan = useRemoval(ids, all);
  const unsaved = useUnsaved(ids);
  const rows = new Map((plan.data?.rows ?? []).map((row) => [row.workspace.id, row]));
  const losses = ids.flatMap((id) => (rows.has(id) ? removalLosses(rows.get(id)!, dropBranches) : []));
  const blocked = ids.flatMap((id) => rows.get(id)?.blockers ?? []);
  const lossKey = JSON.stringify([plan.data?.token, dropBranches]);
  const ready = !all || !ids.length || (!!plan.data && !plan.isFetching && !blocked.length && !unsaved && (!losses.length || accepted === lossKey));

  async function submit() {
    if (!ready || busy) return;
    await run(async () => {
      const kept = members.filter((member) => !ids.includes(member.id)).map((member) => member.id);
      const result = await deleteTask({
        id: task.id,
        ids,
        ...(ids.length && {
          lossToken: plan.data!.token,
          forceRemoval: ids.some((id) => needsForce(rows.get(id)!)),
          branchAction: dropBranches ? "drop" as const : "keep" as const,
        }),
      }).catch(async (failure) => {
        if (ids.length) await plan.refetch();
        throw failure;
      });
      if (result.failure) {
        await plan.refetch();
        throw new Error(result.failure);
      }
      if (!ids.length) {
        toast(msg("Task deleted"), {
          duration: 10_000,
          action: {
            label: msg("Undo"),
            onClick: () => void restoreTask(task.id, kept).catch((failure) => toast.error(taskError(failure))),
          },
        });
      }
    });
  }

  return (
    <TaskDialogFrame
      title={finish ? msg("Finish task “{{name}}”?", { name: task.displayName }) : msg("Delete task “{{name}}”?", { name: task.displayName })}
      busy={busy}
      error={error || (plan.error ? taskError(plan.error) : "")}
      size="list"
      onSubmit={() => void submit()}
      footer={
        <Button type="submit" variant={all ? "destructive" : "default"} disabled={busy || !ready}>
          {busy ? msg("Deleting…") : ids.length ? msg("Delete task and worktrees: {{count}}", { count: ids.length }) : msg("Delete task")}
        </Button>
      }
    >
      <div role="radiogroup" aria-label={msg("What to delete")}>
        <label className="task-option">
          <Radio name="task-delete" checked={!all} disabled={busy} onChange={() => setAll(false)} />
          <span><b>{msg("Only the task")}</b><small>{msg("Worktrees and their chats move to Projects.")}</small></span>
        </label>
        <label className="task-option" data-disabled={!existing.length || undefined}>
          <Radio name="task-delete" checked={all} disabled={busy || !existing.length} onChange={() => setAll(true)} />
          <span><b>{msg("Task and worktrees")}</b><small>{msg("Folders are removed from disk. Projects stay in Soviff.")}</small></span>
        </label>
      </div>
      {all && (
        <>
          <div className="task-rows">
            {existing.map((member) => {
              const row = rows.get(member.id);
              const on = !skipped.has(member.id);
              const lost = row ? removalLosses(row, dropBranches) : [];
              const blockers = row?.blockers ?? [];
              return (
                <label key={member.id} className="task-line">
                  <Checkbox checked={on} disabled={busy} onCheckedChange={(value) => setSkipped((previous) => {
                    const next = new Set(previous);
                    if (value === true) next.delete(member.id);
                    else next.add(member.id);
                    return next;
                  })} />
                  {projects[member.projectId] && <ProjectBadge project={projects[member.projectId]} sidebar />}
                  <b>{projects[member.projectId]?.displayName ?? member.displayName}</b>
                  <span className="task-line-end" data-loss={(on && (lost.length > 0 || blockers.length > 0)) || undefined}>
                    {!on ? msg("moves to Projects")
                      : !row ? msg("Checking…")
                      : blockers.length ? blockers.map((blocker) => msg(blocker)).join(", ")
                      : lost.length ? msg("Will be lost: {{list}}", { list: lost.join(", ") })
                      : msg("nothing to lose")}
                  </span>
                </label>
              );
            })}
          </div>
          <label className="flex items-center gap-2 text-ui">
            <Checkbox checked={dropBranches} disabled={busy} onCheckedChange={(value) => setDropBranches(value === true)} />
            {msg("Delete local branches too")}
          </label>
          {unsaved && <p role="alert" className="text-xs text-destructive">{msg("Unsaved editor buffer")}</p>}
          {losses.length > 0 && (
            <Loss checked={accepted === lossKey} onChange={(value) => setAccepted(value ? lossKey : "")}>
              {msg("Delete unsaved work permanently")}
            </Loss>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">{msg("Shared chats are deleted together with the task.")}</p>
    </TaskDialogFrame>
  );
}

async function moveChatTabs(workspace: Workspace, main: Workspace, chats: string[]) {
  await loadLayout(main.id);
  const group = currentLayout(main.id)?.activeGroupId;
  if (!group) return;
  for (const id of chats) {
    const thread = useThreadsStore.getState().threadsById[id];
    if (thread) apply(main.id, { type: "open", background: true, tab: makeChatTab(main.id, group, { ...thread, workspaceId: main.id }) });
  }
  const route = useRouterStore.getState().route;
  if (route.screen === "workspaces" && route.workspaceId === workspace.id)
    useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: main.id, ...(chats[0] && { tabId: "chat:" + chats[0] }) }, { replace: true });
}

function DeleteWorktree({ workspace }: { workspace: Workspace }) {
  const project = useProjectsStore((state) => state.byId[workspace.projectId]);
  const main = useWorkspacesStore((state) => Object.values(state.byId).find((item) => item.projectId === workspace.projectId && item.isMain));
  const deleteChats = useSettingsStore((state) => state.settings.deleteWorkspaceChats);
  const ids = useMemo(() => [workspace.id], [workspace.id]);
  const plan = useRemoval(ids, true);
  const local = useQuery({
    queryKey: ["local-preview", workspace.id],
    queryFn: ({ signal }) => previewLocal(ids, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const [branch, setBranch] = useState<BranchAction>("keep");
  const [accepted, setAccepted] = useState("");
  const { busy, error, run } = useAction();
  const unsaved = useUnsaved(ids);
  const row = plan.data?.rows[0];
  const folder = local.data?.[0];
  const refusal = row?.changes?.length
    ? msg("Commit the changes in the worktree first.")
    : folder?.reason
      ? msg(folder.reason)
      : folder?.changes.length
        ? msg("The main folder has uncommitted changes: {{files}}.", { files: files(folder.changes.length) })
        : "";
  const lost = row ? removalLosses(row, branch === "drop") : [];
  const lossKey = JSON.stringify([plan.data?.token, branch]);
  const ready = !!row && !plan.isFetching && !row.blockers?.length && !unsaved && (branch !== "take" || (!refusal && !!folder)) &&
    (!lost.length || accepted === lossKey);
  const options: { id: BranchAction; title: string; detail: string; off?: boolean }[] = [
    { id: "keep", title: msg("Keep the branch"), detail: msg("You can open it later.") },
    { id: "take", title: msg("Open the branch in the main folder"), detail: refusal || msg("Chats of this repository move to the project."), off: !!refusal || !folder },
    { id: "drop", title: msg("Delete the local branch too"), detail: msg("The branch on the server and its review stay.") },
  ];
  async function submit() {
    if (!ready || !row) return;
    const chats = branch === "take"
      ? (currentLayout(workspace.id)?.tabs ?? []).filter((tab) => tab.contentType === "agent-session").map((tab) => tab.entityId)
      : [];
    await run(async () => {
      const result = await api<{ failure?: string }>("workspace/delete", {
        ids, lossToken: plan.data!.token, forceRemoval: needsForce(row), branchAction: branch,
      }).catch(async (failure) => {
        await plan.refetch();
        throw failure;
      });
      if (result.failure) throw new Error(result.failure);
      if (project) void invalidateRepoQueries(project.path);
      if (branch === "take" && main) await moveChatTabs(workspace, main, chats);
    });
  }
  return (
    <TaskDialogFrame
      title={msg("Delete the {{name}} worktree?", { name: project?.displayName ?? workspace.displayName })}
      description={msg("The folder is removed from disk. The project stays in Soviff.")}
      busy={busy}
      error={error || (plan.error ? taskError(plan.error) : "")}
      onSubmit={() => void submit()}
      footer={<Button type="submit" variant="destructive" disabled={busy || !ready}>{busy ? msg("Deleting…") : msg("Delete worktree")}</Button>}
    >
      <div role="radiogroup" aria-label={msg("What to do with the branch")}>
        {options.map((option) => (
          <label key={option.id} className="task-option" data-disabled={option.off || undefined}>
            <Radio name="worktree-branch" checked={branch === option.id} disabled={busy || option.off} onChange={() => setBranch(option.id)} />
            <span><b>{option.title}</b><small>{option.detail}</small></span>
          </label>
        ))}
      </div>
      {row?.blockers?.map((blocker) => <p key={blocker} role="alert" className="text-xs text-destructive">{msg(blocker)}</p>)}
      {unsaved && <p role="alert" className="text-xs text-destructive">{msg("Unsaved editor buffer")}</p>}
      {lost.length > 0 && (
        <Loss checked={accepted === lossKey} onChange={(value) => setAccepted(value ? lossKey : "")}>
          {msg("Will be lost: {{list}}. Delete permanently", { list: lost.join(", ") })}
        </Loss>
      )}
      {branch !== "take" && (
        <p className="text-xs text-muted-foreground">{deleteChats ? msg("Chats will also be deleted.") : msg("Chats are kept in history.")}</p>
      )}
    </TaskDialogFrame>
  );
}

function OpenLocally({ ids }: { ids: string[] }) {
  const projects = useProjectsStore((state) => state.byId);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const { busy, error, run } = useAction();
  const preview = useQuery({
    queryKey: ["local-preview", ...ids],
    queryFn: ({ signal }) => previewLocal(ids, signal),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const rows = preview.data ?? [];
  const chosen = rows.filter((row) => !row.reason && !skipped.has(row.workspaceId));
  const dirty = chosen.filter((row) => row.changes.length > 0);
  return (
    <TaskDialogFrame
      title={msg("Open the task in the main folders")}
      description={msg("Run the task code in your usual setup. Worktrees and chats stay in place, and one button returns the previous branches.")}
      busy={busy}
      error={error || (preview.error ? taskError(preview.error) : "")}
      size="list"
      onSubmit={() => {
        if (chosen.length && !dirty.length) void run(async () => {
          await openLocally(chosen.map((row) => row.workspaceId));
          for (const row of chosen) if (projects[row.projectId]) void invalidateRepoQueries(projects[row.projectId].path);
        });
      }}
      footer={<Button type="submit" disabled={busy || preview.isFetching || !chosen.length || dirty.length > 0}>{msg("Open: {{count}}", { count: chosen.length })}</Button>}
    >
      <div className="task-rows">
        {rows.map((row) => {
          const project = projects[row.projectId];
          return (
            <label key={row.workspaceId} className="task-line">
              <Checkbox checked={!row.reason && !skipped.has(row.workspaceId)} disabled={busy || !!row.reason} onCheckedChange={(value) => setSkipped((previous) => {
                const next = new Set(previous);
                if (value === true) next.delete(row.workspaceId);
                else next.add(row.workspaceId);
                return next;
              })} />
              {project && <ProjectBadge project={project} sidebar />}
              <b>{project?.displayName}</b>
              <span className="task-line-end" data-loss={dirty.includes(row) || undefined}>
                {row.reason ? msg(row.reason)
                  : row.changes.length ? msg("the main folder has uncommitted changes: {{files}}", { files: files(row.changes.length) })
                  : <code>{row.current || msg("commit")} → {row.commit.slice(0, 7)}</code>}
              </span>
            </label>
          );
        })}
      </div>
      {dirty.length > 0 && <p className="text-xs text-destructive">{msg("Commit your changes or clear the checkbox. No folder has been switched yet.")}</p>}
      {chosen.some((row) => row.uncommitted > 0) && <p className="text-xs text-muted-foreground">{msg("Uncommitted changes in worktrees will not be there.")}</p>}
    </TaskDialogFrame>
  );
}

export function TaskDialogs() {
  const dialog = useTaskDialog((state) => state.dialog);
  const task = useProjectsStore((state) => (dialog && "taskId" in dialog ? state.byId[dialog.taskId] : undefined));
  const workspace = useWorkspacesStore((state) => (dialog?.kind === "worktree" ? state.byId[dialog.workspaceId] : undefined));
  if (!dialog) return null;
  if (dialog.kind === "local") return <OpenLocally ids={dialog.ids} />;
  if (dialog.kind === "worktree") return workspace ? <DeleteWorktree key={workspace.id} workspace={workspace} /> : null;
  if (!task) return null;
  if (dialog.kind === "add") return <AddRepositories key={task.id} task={task} />;
  if (dialog.kind === "publish") return <PublishTask key={task.id} task={task} />;
  if (dialog.kind === "rename") return <RenameTask key={task.id} task={task} />;
  return <DeleteTask key={task.id} task={task} finish={dialog.finish} />;
}

export const localIds = (members: Workspace[]) => members.filter(memberUsable).map((member) => member.id);
