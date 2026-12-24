import { Bone, SkeletonRows } from "../../../shared/ui/skeleton";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, LoaderCircle, Send } from "lucide-react";
import { toast } from "sonner";
import type { Thread } from "../../../entities/session/model/types";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { openTarget } from "../../../shared/api/activity";
import { tasksWindow } from "../../../shared/router/hash-router";
import { copyText } from "../../../shared/lib/clipboard";
import { msg } from "../../../shared/i18n/use-translate";
import { RefreshButton } from "../../../shared/ui/refresh-icon";
import { Button } from "../../../shared/ui/button";
import { Input, Textarea } from "../../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { SidebarStatus, sidebarState } from "../../../widgets/sidebar/ui/SidebarStatus";
import { openWorkspace } from "../../../widgets/sidebar/ui/WorkspaceMenu";
import { jiraApi } from "./api";
import { formatRelativeDate } from "./helpers";
import { errorText, useMyself, type JiraMutate } from "./issue-data";
import { Person } from "./JiraBits";
import { JiraIssueMarkdown } from "./JiraIssueMarkdown";
import type { JiraComment, JiraIssue, JiraUser } from "./types";

export async function copyWithToast(text: string, done: string) {
  try {
    await copyText(text);
    toast.success(done);
  } catch {
    toast.error(msg("Could not copy to clipboard"));
  }
}

export const NotSet = () => <span className="text-muted-foreground">{msg("Not set")}</span>;

export function IssueChats({ chats }: { chats: readonly Thread[] }) {
  const workspaces = useWorkspacesStore((state) => state.byId);
  const projects = useProjectsStore((state) => state.byId);
  return (
    <div className="-mx-2 grid">
      {chats.map((chat) => {
        const workspace = workspaces[chat.workspaceId ?? ""];
        return (
          <button key={chat.id} type="button" className="jira-row" onClick={() => (tasksWindow ? openTarget(chat.workspaceId!, "chat:" + chat.id) : openWorkspace(chat.workspaceId!, chat.id))}>
            <SidebarStatus state={sidebarState(chat.status, chat.unread)} />
            <span className="min-w-0 flex-1 truncate">{chatDisplayTitle(chat.title)}</span>
            <small>{projects[workspace?.projectId ?? ""]?.displayName}</small>
          </button>
        );
      })}
    </div>
  );
}

export function IssueLoadError({ error, onRetry }: { error: unknown; onRetry: () => Promise<unknown> }) {
  if (!error) return null;
  return (
    <div role="alert" className="mb-3 flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-ui text-destructive">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{errorText(error)}</span>
      <RefreshButton variant="outline" size="xs" onRefresh={onRetry}>{msg("Retry")}</RefreshButton>
    </div>
  );
}

export function IssueDescription({ issue, loading }: { issue: JiraIssue; loading: boolean }) {
  if (loading && !issue.description)
    return <div className="loading-cue grid gap-2" role="status" aria-label={msg("Loading…")}><Bone className="h-3 w-full" /><Bone className="h-3 w-11/12" /><Bone className="h-3 w-3/5" /></div>;
  return issue.description?.trim()
    ? <JiraIssueMarkdown content={issue.description} className="text-sm leading-relaxed" />
    : <p className="text-ui text-muted-foreground">{msg("No description provided.")}</p>;
}

export function IssueComments({ comments, siteId, error, loading, onRetry }: {
  comments: readonly JiraComment[];
  siteId?: string;
  error: unknown;
  loading: boolean;
  onRetry: () => Promise<unknown>;
}) {
  if (error)
    return (
      <div className="grid justify-items-start gap-2" role="alert">
        <p className="text-ui text-destructive">{error instanceof Error ? error.message : String(error)}</p>
        <RefreshButton variant="outline" size="xs" onRefresh={onRetry} pending={loading}>{msg("Retry")}</RefreshButton>
      </div>
    );
  if (!comments.length)
    return loading
      ? <SkeletonRows rows={3} icon detail />
      : <p className="text-ui text-muted-foreground">{msg("No comments yet.")}</p>;
  return (
    <div className="grid gap-2.5">
      {comments.map((comment) => (
        <article key={comment.id} className="jira-comment">
          <header>
            <Person user={comment.user ?? { displayName: msg("Unknown") }} siteId={siteId} compact />
            <span className="truncate font-medium">{comment.user?.displayName ?? msg("Unknown")}</span>
            <time className="ml-auto flex-none text-xs text-muted-foreground" dateTime={comment.createdAt}>{formatRelativeDate(comment.createdAt)}</time>
          </header>
          <JiraIssueMarkdown content={comment.body} className="text-sm leading-relaxed" />
        </article>
      ))}
    </div>
  );
}

const drafts = new Map<string, string>();

export function CommentForm({ issue }: { issue: JiraIssue }) {
  const client = useQueryClient();
  const id = (issue.siteId ?? "") + ":" + issue.key;
  const [draft, setDraft] = useState(() => drafts.get(id) ?? "");
  const [busy, setBusy] = useState(false);
  const change = (text: string) => {
    if (text) drafts.set(id, text);
    else drafts.delete(id);
    setDraft(text);
  };
  async function submit() {
    if (!draft.trim() || busy) return;
    setBusy(true);
    try {
      const result = await jiraApi.addComment(issue.key, draft.trim(), issue.siteId);
      if (!result.ok) throw new Error(result.error || msg("Failed to add comment"));
      await client.invalidateQueries({ queryKey: ["jira-issue-comments", issue.siteId ?? "", issue.key] });
      change("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        void submit();
      }}
    >
      <Textarea rows={2} className="min-h-12 flex-1 resize-y" value={draft} disabled={busy} placeholder={msg("Add a Jira comment...")} aria-label={msg("Comment")} onChange={(event) => change(event.target.value)} />
      <Button type="submit" variant="outline" disabled={!draft.trim() || busy}>
        {busy ? <LoaderCircle className="animate-spin" /> : <Send />}
        {msg("Comment")}
      </Button>
    </form>
  );
}

export function AssigneePicker({ issue, disabled, mutate, children }: {
  issue: JiraIssue;
  disabled: boolean;
  mutate: JiraMutate;
  children: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [settled, setSettled] = useState("");
  const me = useMyself(issue.siteId);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const found = useQuery({
    queryKey: ["jira-users", issue.siteId ?? "", issue.project.key, settled],
    enabled: open,
    staleTime: 30_000,
    queryFn: ({ signal }) => jiraApi.listAssignableUsers(issue.project.key, settled, issue.siteId, signal),
    placeholderData: (previous) => previous,
  });
  const own = (user: JiraUser) => Number(user.accountId === me?.accountId);
  const users = [...(found.data ?? [])].sort((a, b) => own(b) - own(a) || a.displayName.localeCompare(b.displayName));
  const assign = (user?: JiraUser) => {
    setOpen(false);
    if (user?.accountId !== issue.assignee?.accountId)
      void mutate("assignee", user ? { assigneeAccountId: user.accountId } : { clearAssignee: true }, { assignee: user });
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>{children}</PopoverTrigger>
      <PopoverContent align="start" wheelScroll className="scrollbar-sleek max-h-[min(18rem,var(--radix-popover-content-available-height,18rem))] w-64 overflow-x-hidden overflow-y-auto overscroll-none p-1 pr-5">
        <Input density="compact" className="mb-1" autoFocus value={query} placeholder={msg("Search users")} aria-label={msg("Search users")} onChange={(event) => setQuery(event.target.value)} />
        <button type="button" className="jira-row" onClick={() => assign()}>{msg("Unassigned")}</button>
        <div data-stale={found.isPlaceholderData || undefined}>
          {users.map((user) => (
            <button key={user.accountId} type="button" className="jira-row" onClick={() => assign(user)}>
              <Person user={user} siteId={issue.siteId} />
              <span className="flex-1" />
              {user.accountId === me?.accountId && <small>{msg("you")}</small>}
              {user.accountId === issue.assignee?.accountId && <Check className="size-3.5" />}
            </button>
          ))}
        </div>
        {!users.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">{found.error ? String(found.error) : found.isFetching ? msg("Loading…") : msg("No users found")}</p>}
      </PopoverContent>
    </Popover>
  );
}

export function PriorityPicker({ issue, disabled, mutate, children }: {
  issue: JiraIssue;
  disabled: boolean;
  mutate: JiraMutate;
  children: React.ReactElement;
}) {
  const [open, setOpen] = useState(false);
  const priorities = useQuery({
    queryKey: ["jira-priorities", issue.siteId ?? ""],
    enabled: open,
    staleTime: 300_000,
    queryFn: ({ signal }) => jiraApi.listPriorities(issue.siteId, signal),
  });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>{children}</PopoverTrigger>
      <PopoverContent align="start" wheelScroll className="scrollbar-sleek max-h-[min(18rem,var(--radix-popover-content-available-height,18rem))] w-48 overflow-x-hidden overflow-y-auto overscroll-none p-1">
        {(priorities.data ?? []).map((priority) => (
          <button
            key={priority.id}
            type="button"
            className="jira-row"
            onClick={() => {
              setOpen(false);
              void mutate("priority", { priorityId: priority.id }, { priority });
            }}
          >
            {priority.name}
            <span className="flex-1" />
            {priority.id === issue.priority?.id && <Check className="size-3.5" />}
          </button>
        ))}
        {!priorities.data && <p className="px-2 py-1.5 text-xs text-muted-foreground">{priorities.error ? String(priorities.error) : msg("Loading…")}</p>}
      </PopoverContent>
    </Popover>
  );
}
