import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Markdown from "react-markdown";
import { Check, Copy, ExternalLink, Loader2, Pencil, Play, Send, X } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetTitle } from "../../../shared/ui/sheet";
import { Button } from "../../../shared/ui/button";
import { msg } from "../../../shared/i18n/use-translate";
import { browse } from "../data";
import { jiraApi } from "./api";
import { formatRelativeDate } from "./helpers";
import { JiraIssueMetaSidebar } from "./JiraIssueMetaSidebar";
import type { JiraIssue } from "./types";

interface JiraIssueWorkspaceProps {
  issue: JiraIssue | null;
  onClose: () => void;
  onStartWorkspace: (issue: JiraIssue) => void;
  onIssueMutated: () => void;
}

export function JiraIssueWorkspace({
  issue,
  onClose,
  onStartWorkspace,
  onIssueMutated,
}: JiraIssueWorkspaceProps) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [savingTitle, setSavingTitle] = useState(false);

  const [editingDesc, setEditingDesc] = useState(false);
  const [descDraft, setDescDraft] = useState("");
  const [savingDesc, setSavingDesc] = useState(false);

  const [commentText, setCommentText] = useState("");
  const [submittingComment, setSubmittingComment] = useState(false);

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

  const activeIssue = detailQuery.data ?? issue;

  useEffect(() => {
    setEditingTitle(false);
    setEditingDesc(false);
    setCommentText("");
  }, [issue?.key]);

  if (!activeIssue) return null;

  function refreshAll() {
    void detailQuery.refetch();
    void queryClient.invalidateQueries({ queryKey: ["jira-transitions", activeIssue!.siteId ?? "", activeIssue!.key] });
    onIssueMutated();
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(activeIssue!.key);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  }

  async function saveTitle() {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === activeIssue!.title) {
      setEditingTitle(false);
      return;
    }
    setSavingTitle(true);
    try {
      const res = await jiraApi.updateIssue(activeIssue!.key, { title: trimmed }, activeIssue!.siteId);
      if (!res.ok) {
        toast.error(res.error || msg("Failed to update title"));
        return;
      }
      setEditingTitle(false);
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingTitle(false);
    }
  }

  async function saveDescription() {
    setSavingDesc(true);
    try {
      const res = await jiraApi.updateIssue(
        activeIssue!.key,
        { description: descDraft },
        activeIssue!.siteId,
      );
      if (!res.ok) {
        toast.error(res.error || msg("Failed to update description"));
        return;
      }
      setEditingDesc(false);
      refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingDesc(false);
    }
  }

  async function submitComment() {
    const body = commentText.trim();
    if (!body) return;
    setSubmittingComment(true);
    try {
      const res = await jiraApi.addComment(activeIssue!.key, body, activeIssue!.siteId);
      if (!res.ok) {
        toast.error(res.error || msg("Failed to add comment"));
        return;
      }
      setCommentText("");
      void commentsQuery.refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingComment(false);
    }
  }

  return (
    <Sheet open={Boolean(issue)} onOpenChange={(v) => { if (!v) onClose(); }}>
      <SheetContent hideCloseButton className="flex flex-col p-0 sm:max-w-[840px]">
        <header className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {activeIssue.issueType.iconUrl ? (
              <img
                src={activeIssue.issueType.iconUrl}
                alt={activeIssue.issueType.name}
                className="size-4 shrink-0"
              />
            ) : null}
            <button
              type="button"
              onClick={() => void copyKey()}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title={msg("Copy issue key")}
            >
              <span>{activeIssue.key}</span>
              {copied ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3 opacity-60" />}
            </button>
            {activeIssue.siteName && (
              <span className="truncate text-[11px] text-muted-foreground">
                · {activeIssue.siteName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => void browse(activeIssue.url)}
            >
              <ExternalLink className="size-3.5" />
              {msg("Open in Jira")}
            </Button>
            <Button
              size="sm"
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => {
                onClose();
                onStartWorkspace(activeIssue);
              }}
            >
              <Play className="size-3" />
              {msg("Start workspace")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="size-7 p-0 text-muted-foreground hover:text-foreground"
              onClick={onClose}
              aria-label={msg("Close")}
            >
              <X className="size-4" />
            </Button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
          <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-5 py-4">
            <div>
              {editingTitle ? (
                <div className="flex flex-col gap-2">
                  <input
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveTitle();
                      if (e.key === "Escape") setEditingTitle(false);
                    }}
                    className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-base font-semibold outline-none focus:ring-2 focus:ring-ring"
                    autoFocus
                  />
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" className="h-7 text-xs" disabled={savingTitle} onClick={() => void saveTitle()}>
                      {savingTitle ? msg("Saving…") : msg("Save")}
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditingTitle(false)}>
                      {msg("Cancel")}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="group flex items-start gap-2">
                  <SheetTitle
                    className="flex-1 cursor-pointer rounded px-1 -mx-1 py-0.5 text-lg font-semibold leading-snug hover:bg-accent/50"
                    onClick={() => {
                      setTitleDraft(activeIssue.title);
                      setEditingTitle(true);
                    }}
                  >
                    {activeIssue.title}
                  </SheetTitle>
                  <button
                    type="button"
                    onClick={() => {
                      setTitleDraft(activeIssue.title);
                      setEditingTitle(true);
                    }}
                    className="mt-1 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100"
                    aria-label={msg("Edit title")}
                  >
                    <Pencil className="size-3.5" />
                  </button>
                </div>
              )}
            </div>

            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {msg("Description")}
                </h3>
                {!editingDesc && (
                  <button
                    type="button"
                    onClick={() => {
                      setDescDraft(activeIssue.description ?? "");
                      setEditingDesc(true);
                    }}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <Pencil className="size-3" />
                    {msg("Edit")}
                  </button>
                )}
              </div>

              {editingDesc ? (
                <div className="flex flex-col gap-2">
                  <textarea
                    rows={8}
                    value={descDraft}
                    onChange={(e) => setDescDraft(e.target.value)}
                    placeholder={msg("Add a description…")}
                    className="w-full rounded-md border border-input bg-background p-2.5 text-xs leading-relaxed outline-none focus:ring-2 focus:ring-ring"
                    autoFocus
                  />
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" className="h-7 text-xs" disabled={savingDesc} onClick={() => void saveDescription()}>
                      {savingDesc ? msg("Saving…") : msg("Save")}
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditingDesc(false)}>
                      {msg("Cancel")}
                    </Button>
                  </div>
                </div>
              ) : activeIssue.description ? (
                <article
                  onClick={() => {
                    setDescDraft(activeIssue.description ?? "");
                    setEditingDesc(true);
                  }}
                  className="prose prose-sm dark:prose-invert max-w-none cursor-text rounded-md border border-border/50 bg-muted/20 p-3 text-xs leading-relaxed"
                >
                  <Markdown>{activeIssue.description}</Markdown>
                </article>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDescDraft("");
                    setEditingDesc(true);
                  }}
                  className="rounded-md border border-dashed border-border/70 px-3 py-4 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
                >
                  {msg("Add a description…")}
                </button>
              )}
            </section>

            <section className="flex flex-col gap-3 border-t border-border/60 pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {msg("Comments")} {commentsQuery.data ? `(${commentsQuery.data.length})` : ""}
              </h3>

              <div className="flex flex-col gap-2">
                <textarea
                  rows={3}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void submitComment();
                    }
                  }}
                  placeholder={msg("Write a comment… (⌘Enter to send)")}
                  className="w-full rounded-md border border-input bg-background p-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    className="h-7 gap-1.5 text-xs"
                    disabled={!commentText.trim() || submittingComment}
                    onClick={() => void submitComment()}
                  >
                    {submittingComment ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Send className="size-3" />
                    )}
                    {msg("Comment")}
                  </Button>
                </div>
              </div>

              {commentsQuery.isLoading ? (
                <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  {msg("Loading comments…")}
                </div>
              ) : commentsQuery.error ? (
                <p className="text-xs text-destructive">{String(commentsQuery.error)}</p>
              ) : (commentsQuery.data?.length ?? 0) === 0 ? (
                <p className="text-xs text-muted-foreground">{msg("No comments yet")}</p>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {commentsQuery.data!.map((comment) => (
                    <div
                      key={comment.id}
                      className="rounded-md border border-border/60 bg-muted/20 p-3 text-xs"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          {comment.user?.avatarUrl ? (
                            <img
                              src={comment.user.avatarUrl}
                              alt=""
                              className="size-4 rounded-full object-cover"
                            />
                          ) : null}
                          <span>{comment.user?.displayName || msg("Unknown")}</span>
                        </div>
                        <time
                          dateTime={comment.createdAt}
                          className="text-[11px] text-muted-foreground"
                        >
                          {formatRelativeDate(comment.createdAt)}
                        </time>
                      </div>
                      <div className="prose prose-sm dark:prose-invert max-w-none text-xs leading-relaxed">
                        <Markdown>{comment.body}</Markdown>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <JiraIssueMetaSidebar issue={activeIssue} onUpdated={refreshAll} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
