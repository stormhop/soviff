import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Clipboard, ExternalLink, GitBranch, LoaderCircle, RefreshCw, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../../../shared/ui/sheet";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../shared/ui/tooltip";
import { copyText } from "../../../shared/lib/clipboard";
import { msg } from "../../../shared/i18n/use-translate";
import { browse } from "../data";
import { jiraApi } from "./api";
import { buildJiraBranchName, buildJiraIssuePrompt, formatRelativeDate, parseJiraLabels } from "./helpers";
import { JiraIssueMarkdown } from "./JiraIssueMarkdown";
import { JiraIssueMetadataBar, JiraIssueWorkspaceHeader, type JiraMutate } from "./JiraIssueWorkspaceChrome";
import { JiraIcon } from "../../settings/ui/integrations/JiraIcon";
import type { JiraComment, JiraIssue } from "./types";

interface JiraIssueWorkspaceProps {
  issue: JiraIssue | null;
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
    { label: msg("Copy URL"), icon: Clipboard, action: () => void copyWithToast(issue.url, msg("URL copied")) },
    { label: msg("Copy key"), icon: Clipboard, action: () => void copyWithToast(issue.key, msg("Key copied")) },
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

export function JiraIssueWorkspace({ issue, onClose, onStartWorkspace, onIssueMutated }: JiraIssueWorkspaceProps) {
  const queryClient = useQueryClient();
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
      void queryClient.invalidateQueries({ queryKey: ["jira-transitions", displayed.siteId ?? "", displayed.key] });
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

  return (
    <Sheet open={issue !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        hideCloseButton
        className="w-[min(92vw,780px)] p-0 sm:max-w-[780px]"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <SheetTitle className="sr-only">{displayed?.title ?? msg("Jira issue")}</SheetTitle>
        <SheetDescription className="sr-only">
          {msg("Preview, edit, and start work from the selected issue.")}
        </SheetDescription>
        {displayed ? (
          <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
            <JiraIssueWorkspaceHeader
              issue={displayed}
              loading={detailQuery.isFetching}
              onUse={startWorkspace}
              onClose={onClose}
            />
            <JiraIssueMetadataBar
              key={issueIdentity}
              issue={displayed}
              pendingField={pendingField}
              mutate={mutate}
            />
            <div className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-[minmax(0,1fr)_228px]">
              <div className="scrollbar-sleek min-h-0 overflow-y-auto">
                <section className="border-b border-border/40 px-4 py-4">
                  <div className="grid gap-2">
                    <label className="text-[11px] font-medium text-muted-foreground">{msg("Title")}</label>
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
                        className="h-8 text-xs md:text-xs"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={saveTitle}
                        disabled={pendingField === "title"}
                        aria-label={msg("Save title")}
                      >
                        {pendingField === "title" ? (
                          <LoaderCircle className="size-4 animate-spin" />
                        ) : (
                          <Save className="size-4" />
                        )}
                      </Button>
                    </div>
                    <label className="mt-2 text-[11px] font-medium text-muted-foreground">{msg("Labels")}</label>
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

                <section className="border-b border-border/40 px-4 py-4">
                  <div className="mb-2 flex items-center gap-2">
                    <JiraIcon className="size-3 text-muted-foreground" />
                    <span className="text-xs font-medium text-foreground">{displayed.issueType.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {displayed.project.key} · {displayed.assignee?.displayName ?? msg("Unassigned")}
                    </span>
                  </div>
                  {displayed.description?.trim() ? (
                    <JiraIssueMarkdown content={displayed.description} className="text-[14px] leading-relaxed" />
                  ) : (
                    <p className="text-sm italic text-muted-foreground">{msg("No description provided.")}</p>
                  )}
                </section>

                <JiraIssueComments
                  comments={comments}
                  error={commentsError}
                  loading={commentsQuery.isFetching}
                  onRetry={() => void commentsQuery.refetch()}
                />
              </div>

              <aside className="border-t border-border/50 bg-muted/20 px-3 py-3 xl:border-l xl:border-t-0">
                <Button onClick={startWorkspace} className="mb-3 w-full justify-center gap-2 sm:hidden">
                  {msg("Start workspace")}
                  <ArrowRight className="size-4" />
                </Button>
                <div className="grid gap-1">
                  {workspaceActions(displayed).map((item) => {
                    const Icon = item.icon;
                    return (
                      <Tooltip key={item.label}>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={item.action}
                            className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition hover:bg-accent hover:text-accent-foreground"
                          >
                            <Icon className="size-3.5 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="left" sideOffset={6}>
                          {item.label}
                        </TooltipContent>
                      </Tooltip>
                    );
                  })}
                </div>
              </aside>
            </div>

            <div className="flex-none border-t border-border/50 bg-background px-3 py-3">
              <div className="flex gap-2">
                <textarea
                  value={commentDraft}
                  onChange={(event) => setCommentDraft(event.target.value)}
                  placeholder={msg("Add a Jira comment...")}
                  aria-label={msg("Comment")}
                  rows={2}
                  disabled={commentSubmitting}
                  className="min-h-10 flex-1 resize-none rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                />
                <Button
                  onClick={() => void submitComment()}
                  disabled={!commentDraft.trim() || commentSubmitting}
                  className="gap-2 self-end"
                >
                  {commentSubmitting ? <LoaderCircle className="size-4 animate-spin" /> : <Send className="size-4" />}
                  {msg("Comment")}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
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
  onRetry: () => void;
}) {
  return (
    <section className="px-4 py-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-medium text-foreground">{msg("Comments")}</span>
          {comments.length > 0 ? <span className="text-[12px] text-muted-foreground">{comments.length}</span> : null}
        </div>
        {error ? (
          <Button variant="outline" size="xs" onClick={onRetry} disabled={loading} className="gap-1">
            {loading ? <LoaderCircle className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
            {msg("Retry")}
          </Button>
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
                <span className="truncate text-[13px] font-semibold text-foreground">
                  {comment.user?.displayName ?? msg("Unknown")}
                </span>
                <span className="shrink-0 text-[12px] text-muted-foreground">{formatRelativeDate(comment.createdAt)}</span>
              </div>
              <div className="px-3 py-2">
                <JiraIssueMarkdown content={comment.body} className="text-[13px] leading-relaxed" />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
