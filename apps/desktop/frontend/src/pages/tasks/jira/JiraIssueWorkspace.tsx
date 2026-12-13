import { RefreshButton } from "@/components/ui/refresh-icon";
import { useEffect, useMemo, useRef, useState, type ComponentType, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Clipboard, ExternalLink, GitBranch, LoaderCircle, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../../../shared/ui/sheet";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { JiraWorkspaceLinks, type JiraLinkedWorkspace } from "./JiraWorkspaceLinks";
import { useRouterStore } from "../../../shared/router/hash-router";
import { copyText } from "../../../shared/lib/clipboard";
import { msg } from "../../../shared/i18n/use-translate";
import { browse } from "../data";
import { jiraApi } from "./api";
import { buildJiraBranchName, buildJiraIssuePrompt, formatRelativeDate, parseJiraLabels } from "./helpers";
import { LinkedReview } from "../LinkedReview";
import { JiraFields } from "./JiraFields";
import { JiraIssueMarkdown } from "./JiraIssueMarkdown";
import { JiraIssueMetadataBar, JiraIssueWorkspaceHeader, type JiraMutate } from "./JiraIssueWorkspaceChrome";
import { JiraIcon } from "../../settings/ui/integrations/JiraIcon";
import type { JiraComment, JiraIssue } from "./types";

const PREVIEW_BREAKPOINT = 730;

interface JiraIssueWorkspaceProps {
  embedded?: boolean;
  pageRef?: RefObject<HTMLDivElement | null>;
  issue: JiraIssue | null;
  workspaces: readonly JiraLinkedWorkspace[];
  onClose: () => void;
  onStartWorkspace: (issue: JiraIssue) => void;
  onIssueMutated: () => void;
}

type WorkspaceAction = {
  label: string;
  icon: ComponentType<{ className?: string }>;
  action: () => void;
};

async function copyWithToast(text: string, done: string) {
  try {
    await copyText(text);
    toast.success(done);
  } catch {
    toast.error(msg("Could not copy to clipboard"));
  }
}

function workspaceActions(issue: JiraIssue): WorkspaceAction[] {
  return [
    { label: msg("Open in Jira"), icon: ExternalLink, action: () => void browse(issue.url) },
    {
      label: msg("Copy URL"),
      icon: Clipboard,
      action: () => void copyWithToast(issue.url, msg("URL copied")),
    },
    {
      label: msg("Copy key"),
      icon: Clipboard,
      action: () => void copyWithToast(issue.key, msg("Key copied")),
    },
    {
      label: msg("Copy suggested branch name"),
      icon: GitBranch,
      action: () => void copyWithToast(buildJiraBranchName(issue), msg("Branch name copied")),
    },
    {
      label: msg("Copy prompt"),
      icon: Clipboard,
      action: () => void copyWithToast(buildJiraIssuePrompt(issue), msg("Prompt copied")),
    },
  ];
}

export function JiraIssueWorkspace({
  embedded,
  pageRef,
  issue,
  workspaces,
  onClose,
  onStartWorkspace,
  onIssueMutated,
}: JiraIssueWorkspaceProps) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [optimistic, setOptimistic] = useState<Partial<JiraIssue>>({});
  const [pendingField, setPendingField] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [labelsDraft, setLabelsDraft] = useState("");
  const [commentDraft, setCommentDraft] = useState("");
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const issueIdentity = issue ? `${issue.siteId ?? ""}:${issue.key}` : "";
  const identityRef = useRef(issueIdentity);
  identityRef.current = issueIdentity;

  const detailQuery = useQuery({
    queryKey: ["jira-issue-detail", issue?.siteId ?? "", issue?.key ?? ""],
    enabled: Boolean(issue),
    staleTime: 10_000,
    queryFn: ({ signal }) => jiraApi.getIssue(issue!.key, issue!.siteId, signal),
  });

  const commentsQuery = useQuery({
    queryKey: ["jira-issue-comments", issue?.siteId ?? "", issue?.key ?? ""],
    enabled: Boolean(issue),
    staleTime: 10_000,
    queryFn: ({ signal }) => jiraApi.listComments(issue!.key, issue!.siteId, signal),
  });

  const base = detailQuery.data ?? issue;
  const displayed = useMemo(() => (base ? { ...base, ...optimistic } : null), [base, optimistic]);

  useEffect(() => {
    setOptimistic({});
    setPendingField(null);
    setCommentDraft("");
  }, [issueIdentity]);

  useEffect(() => {
    setTitleDraft(base?.title ?? "");
  }, [issueIdentity, base?.title]);

  const baseLabels = base?.labels.join(", ") ?? "";
  useEffect(() => {
    setLabelsDraft(baseLabels);
  }, [issueIdentity, baseLabels]);

  const mutate: JiraMutate = async (field, updates, patch) => {
    if (!displayed || pendingField) {
      return { ok: false, error: msg("Another issue change is in progress.") };
    }
    const identity = issueIdentity;
    setPendingField(field);
    if (patch) setOptimistic((prev) => ({ ...prev, ...patch }));
    try {
      const result = await jiraApi.updateIssue(displayed.key, updates, displayed.siteId);
      if (!result.ok) throw new Error(result.error || msg("Failed to update Jira issue."));
      await detailQuery.refetch();
      if (updates.transitionComment) void commentsQuery.refetch();
      void queryClient.invalidateQueries({
        queryKey: ["jira-transitions", displayed.siteId ?? "", displayed.key],
      });
      onIssueMutated();
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : msg("Failed to update Jira issue.");
      if (field !== "transition") toast.error(message);
      return { ok: false, error: message };
    } finally {
      if (identity === identityRef.current) {
        setOptimistic({});
        setPendingField(null);
      }
    }
  };

  const saveTitle = () => {
    if (!displayed) return;
    const title = titleDraft.trim();
    if (!title || title === displayed.title) {
      setTitleDraft(displayed.title);
      return;
    }
    void mutate("title", { title }, { title });
  };

  const saveLabels = () => {
    if (!displayed) return;
    const labels = parseJiraLabels(labelsDraft);
    void mutate("labels", { labels }, { labels });
  };

  const submitComment = async () => {
    const body = commentDraft.trim();
    if (!displayed || !body || commentSubmitting) return;
    setCommentSubmitting(true);
    try {
      const result = await jiraApi.addComment(displayed.key, body, displayed.siteId);
      if (!result.ok) throw new Error(result.error || msg("Failed to add comment"));
      setCommentDraft("");
      void commentsQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setCommentSubmitting(false);
    }
  };

  const startWorkspace = () => {
    if (!displayed) return;
    onClose();
    onStartWorkspace(displayed);
  };

  const comments = commentsQuery.data ?? [];
  const commentsError = commentsQuery.error
    ? commentsQuery.error instanceof Error
      ? commentsQuery.error.message
      : String(commentsQuery.error)
    : null;

  const [narrow, setNarrow] = useState(
    () => (pageRef?.current?.clientWidth ?? window.innerWidth) < PREVIEW_BREAKPOINT,
  );
  useEffect(() => {
    const page = pageRef?.current;
    if (editing || !issue || !page) return;
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < PREVIEW_BREAKPOINT));
    observer.observe(page);
    return () => observer.disconnect();
  }, [editing, issue, pageRef]);
  useEffect(() => {
    if (!issue || narrow) return;
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector('[data-state="open"][role="dialog"], [role="menu"]')
      )
        onClose();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [issue, narrow, onClose]);

  if (!displayed) return null;
  const content = (
    <div className="jira-preview">
      {editing && (
        <JiraFields key={issueIdentity} issue={displayed} mutate={mutate} close={() => setEditing(false)} busy={!!pendingField} />
      )}
      <JiraIssueWorkspaceHeader
        issue={displayed}
        loading={detailQuery.isFetching}
        onClose={onClose}
        onCopyKey={() => void copyWithToast(displayed.key, msg("Key copied"))}
      />
      <div className="px-4 pt-2">
        <div className="flex gap-2">
          <Input
            value={titleDraft}
            aria-label={msg("Title")}
            onChange={(event) => setTitleDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                saveTitle();
              }
            }}
            className="h-8 border-transparent bg-transparent px-0 text-base font-semibold shadow-none focus-visible:px-1 md:text-base"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={saveTitle}
            disabled={!titleDraft.trim() || titleDraft === displayed.title || pendingField === "title"}
            aria-label={msg("Save title")}
          >
            {pendingField === "title" ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Save className="size-4" />
            )}
          </Button>
        </div>
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
        <JiraIssueMetadataBar
          key={issueIdentity}
          issue={displayed}
          pendingField={pendingField}
          mutate={mutate}
        />
        <section className="border-b border-border/40 px-4 py-3">
          <div className="jira-label-field">
            <label className="text-xs font-medium text-muted-foreground">{msg("Labels")}</label>
            <div className="flex gap-2">
              <Input
                value={labelsDraft}
                aria-label={msg("Labels")}
                onChange={(event) => setLabelsDraft(event.target.value)}
                placeholder={msg("backend, bug")}
                className="h-8 text-xs md:text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={saveLabels}
                disabled={pendingField === "labels"}
                aria-label={msg("Save labels")}
              >
                {pendingField === "labels" ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <Save className="size-4" />
                )}
              </Button>
            </div>
          </div>
        </section>

        {displayed.parent && (
          <div className="jira-property">
            <span>{msg("Parent")}</span>
            {displayed.parent.key} · {displayed.parent.title}
          </div>
        )}
        {displayed.reporter && (
          <div className="jira-property">
            <span>{msg("Reporter")}</span>
            {displayed.reporter.displayName}
          </div>
        )}
        {displayed.storyPoints != null && (
          <div className="jira-property">
            <span>{msg("Story points")}</span>
            {displayed.storyPoints}
          </div>
        )}
        {displayed.sprint && (
          <div className="jira-property">
            <span>{msg("Sprint")}</span>
            {displayed.sprint}
          </div>
        )}
        {!embedded && workspaces.some((w) => w.review?.url) && (
          <div className="jira-property">
            <span>{msg("Linked reviews")}</span>
            <div className="flex flex-wrap gap-1">
              {workspaces
                .filter((w) => w.review)
                .map((w) => (
                  <LinkedReview workspace={w} key={w.id} />
                ))}
            </div>
          </div>
        )}
        {workspaces.length > 0 && (
          <div className="jira-property">
            <span>{msg("Workspace")}</span>
            <JiraWorkspaceLinks workspaces={workspaces} />
          </div>
        )}
        <section className="border-b border-border/40 px-4 py-3">
          <h3 className="mb-2 text-xs font-semibold">{msg("Description")}</h3>
          <div className="mb-2 flex items-center gap-2">
            <JiraIcon className="size-3 text-muted-foreground" />
            <span className="text-xs font-medium text-foreground">{displayed.issueType.name}</span>
            <span className="text-xs text-muted-foreground">
              {displayed.project.key} · {displayed.assignee?.displayName ?? msg("Unassigned")}
            </span>
          </div>
          {displayed.description?.trim() ? (
            <JiraIssueMarkdown content={displayed.description} className="text-sm leading-relaxed" />
          ) : (
            <p className="text-sm italic text-muted-foreground">{msg("No description provided.")}</p>
          )}
        </section>

        <JiraIssueComments
          comments={comments}
          error={commentsError}
          loading={commentsQuery.isFetching}
          onRetry={() => commentsQuery.refetch()}
        />
        <div className="flex-none border-t border-border/50 bg-background px-4 py-3">
          <div className="flex gap-2">
            <textarea
              value={commentDraft}
              onChange={(event) => setCommentDraft(event.target.value)}
              placeholder={msg("Add a Jira comment...")}
              aria-label={msg("Comment")}
              rows={2}
              disabled={commentSubmitting}
              className="min-h-10 min-w-0 flex-1 resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
            <Button
              onClick={() => void submitComment()}
              disabled={!commentDraft.trim() || commentSubmitting}
              className="gap-2 self-end"
            >
              {commentSubmitting ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}
              {msg("Comment")}
            </Button>
          </div>
        </div>
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-2.5">
        {workspaces.length === 1 ? (
          <Button
            size="sm"
            className="flex-1"
            onClick={() =>
              useRouterStore.getState().navigate({ screen: "workspaces", workspaceId: workspaces[0].id })
            }
          >
            {msg("Open workspace")}
          </Button>
        ) : (
          <Button size="sm" className="flex-1" onClick={startWorkspace}>
            {msg("Start workspace")}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
          {msg("Edit all fields")}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline">
              {msg("Actions")}
              <ChevronDown className="size-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {workspaces.length === 1 && (
              <DropdownMenuItem onSelect={startWorkspace}>{msg("Start new workspace")}</DropdownMenuItem>
            )}
            {workspaceActions(displayed).map(({ label, icon: Icon, action }) => (
              <DropdownMenuItem key={label} onSelect={action}>
                <Icon className="size-3.5" />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </footer>
    </div>
  );
  if (embedded) return content;
  if (!narrow)
    return (
      <aside aria-label={msg("Jira issue")} className="jira-inspector">
        {content}
      </aside>
    );
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        hideCloseButton
        className="w-[min(94vw,400px)] p-0"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <SheetTitle className="sr-only">{displayed.title}</SheetTitle>
        <SheetDescription className="sr-only">
          {msg("Preview, edit, and start work from the selected issue.")}
        </SheetDescription>
        {content}
      </SheetContent>
    </Sheet>
  );
}

function JiraIssueComments({
  comments,
  error,
  loading,
  onRetry,
}: {
  comments: JiraComment[];
  error: string | null;
  loading: boolean;
  onRetry: () => Promise<unknown>;
}) {
  return (
    <section className="px-4 py-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-ui font-medium text-foreground">{msg("Comments")}</span>
          {comments.length > 0 ? (
            <span className="text-xs text-muted-foreground">{comments.length}</span>
          ) : null}
        </div>
        {error ? (
          <RefreshButton variant="outline" size="xs" onRefresh={onRetry} pending={loading} className="gap-1">
            {msg("Retry")}
          </RefreshButton>
        ) : null}
      </div>
      {error ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      ) : loading && comments.length === 0 ? (
        <div className="flex items-center justify-center py-8">
          <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
        </div>
      ) : comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{msg("No comments yet.")}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {comments.map((comment) => (
            <div key={comment.id} className="rounded-md border border-border/50 bg-muted/20">
              <div className="flex min-w-0 items-center gap-2 border-b border-border/40 px-3 py-2">
                {comment.user?.avatarUrl ? (
                  <img src={comment.user.avatarUrl} alt="" className="size-5 shrink-0 rounded-full" />
                ) : null}
                <span className="truncate text-ui font-semibold text-foreground">
                  {comment.user?.displayName ?? msg("Unknown")}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatRelativeDate(comment.createdAt)}
                </span>
              </div>
              <div className="px-3 py-2">
                <JiraIssueMarkdown content={comment.body} className="text-ui leading-relaxed" />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
