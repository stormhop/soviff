import { useMemo, type ReactNode } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Check, CheckCheck, FolderMinus, GitBranch, GitMerge, GitPullRequest, MoreHorizontal, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import { chatDisplayTitle, type Provider } from "../../entities/provider/model/types";
import { chatStatus } from "../../entities/session/model/chat-status";
import { createChat } from "../../entities/session/model/create-chat";
import { useThreadList } from "../../entities/session/model/thread-list";
import type { Thread } from "../../entities/session/model/types";
import { workspaceSettings } from "../../entities/space/model/spaces";
import { localCheckoutState, memberState, memberUsable, useTask, useTaskMembers } from "../../entities/work-task/model/work-tasks";
import type { HostedReview, Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { openWorktreeLocally, returnMainFolders } from "../../features/work-task/local-checkout";
import { openTaskDialog } from "../../features/work-task/task-dialogs";
import { localIds } from "../../features/work-task/TaskDialogs";
import { openJiraIssue } from "../../pages/tasks/jira/jira-target";
import { detachTaskMember } from "../../shared/api/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { relativeTime } from "../../shared/lib/relative-time";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { Button } from "../../shared/ui/button";
import { DiffStat } from "../../shared/ui/DiffStat";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { openSidebarTab } from "../right-sidebar/tabs";
import { groupState, sidebarState, SidebarStatus } from "../sidebar/ui/SidebarStatus";
import { openWorkspace, reportError } from "../sidebar/ui/WorkspaceMenu";
import { MemberActions, memberMessage } from "./TaskSetup";
import { useUncommitted } from "./TaskStrip";
import "./task-view.css";

const merged = (review?: HostedReview) => review?.state.toLowerCase() === "merged";

function Review({ review }: { review?: HostedReview }) {
  if (!review) return null;
  const { failed, pending, passed } = review.checks ?? {};
  const Icon = merged(review) ? GitMerge : GitPullRequest;
  return (
    <span className="ws-review inline-flex shrink-0 items-center gap-1 text-xs" aria-label={review.provider + " " + review.number + ", " + review.state}>
      <Icon size={13} />
      {review.provider === "GitLab" ? "!" : "#"}{review.number}
      {merged(review) ? null : failed ? <X size={12} className="text-destructive" /> : pending ? null : passed ? <Check size={12} className="text-status-success" /> : null}
    </span>
  );
}

function RepositoryRow({ task, workspace, project, chats }: { task: Project; workspace: Workspace; project: Project; chats: Thread[] }) {
  const count = useUncommitted(workspace);
  const state = memberState(workspace);
  const local = localCheckoutState(workspace, project);
  const status = groupState(chats);
  const details = state === "ready" ? [
    count ? msg("uncommitted: {{files}}", { files: msg("{{count}} files", { count, defaultValue_one: "{{count}} file" }) })
      : workspace.added || workspace.deleted ? msg("everything is committed") : msg("no changes"),
    chats.length ? msg("chats: {{count}}", { count: chats.length }) : "",
  ].filter(Boolean).join(" · ") : memberMessage(workspace);
  return (
    <div className="task-overview-row" data-task-member={workspace.id}>
      <button type="button" className="task-overview-main" onClick={() => openWorkspace(workspace.id)}>
        <ProjectBadge project={project} sidebar className="task-overview-badge" />
        <span className="task-overview-text">
          <b><span className="truncate">{project.displayName}</span>{local && <span className="task-tag">{msg("open locally")}</span>}</b>
          <span data-error={state === "failed" || state === "missing" || undefined}>{details}</span>
        </span>
        {status !== "idle" && <SidebarStatus state={status} />}
        <DiffStat added={workspace.added} deleted={workspace.deleted} hideZero />
        <Review review={workspace.review} />
      </button>
      {state !== "ready" && <MemberActions taskId={task.id} workspace={workspace} project={project} />}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost-muted" aria-label={msg("Actions for ") + project.displayName}><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {local ? (
            <DropdownMenuItem onSelect={() => void returnMainFolders([project.id])}><ArrowDownToLine />{msg("Return the main folder")}</DropdownMenuItem>
          ) : (
            <DropdownMenuItem disabled={!memberUsable(workspace)} onSelect={() => void openWorktreeLocally(workspace.id)}><ArrowDownToLine />{msg("Open in main folder")}</DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void detachTaskMember(task.id, workspace.id).catch(reportError)}><FolderMinus />{msg("Remove from the task")}</DropdownMenuItem>
          {workspace.head && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => openTaskDialog({ kind: "worktree", workspaceId: workspace.id })}><Trash2 />{msg("Delete worktree…")}</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Note({ icon, title, text, local, children }: { icon: ReactNode; title: string; text: string; local?: boolean; children?: ReactNode }) {
  return (
    <div className="task-note" data-local={local || undefined} role="status">
      {icon}
      <div><b>{title}</b><span>{text}</span></div>
      {children}
    </div>
  );
}

export function TaskOverview({ workspaceId, agents }: { workspaceId: string; agents: Provider[] }) {
  const task = useTask(workspaceId);
  const projects = useProjectsStore((state) => state.byId);
  const members = useTaskMembers(task?.id);
  const { threads, now } = useThreadList();
  const byWorkspace = useMemo(() => {
    const groups = new Map<string, Thread[]>();
    for (const thread of Object.values(threads)) {
      if (thread.archived || !thread.workspaceId) continue;
      groups.set(thread.workspaceId, [...(groups.get(thread.workspaceId) ?? []), thread]);
    }
    return groups;
  }, [threads]);
  if (!task?.task) return null;
  const shared = [...(byWorkspace.get(workspaceId) ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const opened = members.flatMap((member) => {
    const state = localCheckoutState(member, projects[member.projectId]);
    return state ? [{ member, stale: state.stale, name: projects[member.projectId].displayName }] : [];
  });
  const stale = opened.filter((item) => item.stale);
  const ids = localIds(members);
  const finished = members.length > 0 && members.every((member) => merged(member.review));
  const added = members.reduce((sum, member) => sum + member.added, 0);
  const deleted = members.reduce((sum, member) => sum + member.deleted, 0);
  const issue = task.task.issueKey;
  async function newChat() {
    try {
      const chat = await createChat({ workspaceId, title: "New chat", provider: workspaceSettings(workspaceId).provider });
      await openSidebarTab(workspaceId, "agent-session", chat.id, chat.title);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <div className="task-overview scrollbar-sleek @container" data-task-overview={task.id}>
      <div className="task-overview-body">
        <div className="task-overview-title">
          <h1>{task.displayName}</h1>
          <Button size="icon-sm" variant="ghost-muted" aria-label={msg("Rename task")} onClick={() => openTaskDialog({ kind: "rename", taskId: task.id })}><Pencil /></Button>
        </div>
        <div className="task-overview-meta">
          {issue && <button type="button" onClick={() => openJiraIssue({ key: issue, siteId: task.task?.issueSite })}>{issue}</button>}
          {task.task.branch && <span><GitBranch size={13} className="shrink-0" /><code>{task.task.branch}</code></span>}
          <span>{msg("{{count}} repositories", { count: members.length, defaultValue_one: "{{count}} repository" })}</span>
          <DiffStat added={added} deleted={deleted} hideZero />
        </div>
        <div className="task-overview-actions">
          {ids.length > 0 && (
            <Button size="xs" onClick={() => openTaskDialog({ kind: "publish", taskId: task.id })}><ArrowUpFromLine />{msg("Commit and push everything…")}</Button>
          )}
          {ids.length > 0 && !opened.length && (
            <Button size="xs" variant="outline" onClick={() => openTaskDialog({ kind: "local", ids })}><ArrowDownToLine />{msg("Open everything locally")}</Button>
          )}
          <Button size="xs" variant="outline" onClick={() => openTaskDialog({ kind: "delete", taskId: task.id, finish: true })}><CheckCheck />{msg("Finish the task…")}</Button>
        </div>
        {opened.length > 0 && (
          <Note
            local
            icon={<ArrowDownToLine size={16} />}
            title={msg("Open in main folders: {{list}}", { list: opened.map((item) => item.name).join(", ") })}
            text={stale.length ? msg("Worktrees have new commits.") : msg("Commit in worktrees: commits in the main folder will not reach the branch.")}
          >
            {stale.length > 0 && <Button size="xs" onClick={() => openTaskDialog({ kind: "local", ids: stale.map((item) => item.member.id) })}>{msg("Update")}</Button>}
            <Button size="xs" variant="outline" onClick={() => void returnMainFolders(opened.map((item) => item.member.projectId))}>{msg("Return as it was")}</Button>
          </Note>
        )}
        {finished && !opened.length && (
          <Note icon={<GitMerge size={16} />} title={msg("All reviews are merged")} text={msg("The worktrees are no longer needed.")} />
        )}
        <section aria-label={msg("Repositories")}>
          <header>
            <h2>{msg("Repositories")}</h2>
            <Button size="xs" variant="outline" onClick={() => openTaskDialog({ kind: "add", taskId: task.id })}><Plus />{msg("Repository")}</Button>
          </header>
          {members.map((member) => projects[member.projectId] && (
            <RepositoryRow key={member.id} task={task} workspace={member} project={projects[member.projectId]} chats={byWorkspace.get(member.id) ?? []} />
          ))}
          {!members.length && <p className="py-4 text-ui text-muted-foreground">{msg("No repositories left. Add one or delete the task.")}</p>}
        </section>
        <section aria-label={msg("Shared chats")}>
          <header>
            <h2>{msg("Shared chats")}</h2>
            <Button size="xs" variant="outline" onClick={() => void newChat()}><Plus />{msg("Chat")}</Button>
          </header>
          {shared.map((chat) => {
            const agent = agents.find((item) => item.id === chat.provider);
            const status = sidebarState(chatStatus(chat), chat.unread);
            return (
              <div className="task-overview-row" key={chat.id}>
                <button type="button" className="task-overview-main" onClick={() => void openSidebarTab(workspaceId, "agent-session", chat.id, chat.title).catch(reportError)}>
                  <span className="grid w-[26px] shrink-0 place-items-center"><AgentIcon agent={agent?.name.toLowerCase().includes("antigravity") ? "antigravity" : chat.provider} className="size-4" /></span>
                  <span className="task-overview-text"><b><span className="truncate">{chatDisplayTitle(chat.title)}</span></b><span>{agent?.name ?? chat.provider}</span></span>
                  {status !== "idle" && <SidebarStatus state={status} />}
                  <DiffStat added={chat.added} deleted={chat.deleted} hideZero />
                  <time dateTime={chat.updatedAt}>{relativeTime(chat.updatedAt, now)}</time>
                </button>
              </div>
            );
          })}
          {!shared.length && <p className="py-4 text-ui text-muted-foreground">{msg("The agent of a shared chat works in every repository of the task.")}</p>}
        </section>
      </div>
    </div>
  );
}
