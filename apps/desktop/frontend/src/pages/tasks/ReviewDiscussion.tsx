import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  MessageSquare,
  Reply,
} from "lucide-react";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { Textarea } from "../../shared/ui/textarea";
import { Button } from "../../shared/ui/button";
import { formatRelativeDate } from "./jira/helpers";
import { TaskIconButton, TaskMarkdown } from "./TaskMarkdown";
import type { ReviewRequest } from "./ReviewInbox";
import { formatHostedError } from "./hosted-error";

type Message = { author: string; body: string; createdAt?: string };
export type Thread = {
  id: string;
  context: string;
  text: string;
  path: string;
  line?: number;
  messages?: Message[];
};

export function threadLocation(thread: Thread) {
  const match = /^(Old line|Line) (\d+)$/.exec(thread.context);
  const number = thread.line || (match ? Number(match[2]) * (match[1] === "Old line" ? -1 : 1) : 0);
  return {
    line: thread.path && number ? number : undefined,
    snippet: thread.path && !match ? thread.context : "",
  };
}

function Comment({ message, url, owner }: { message: Message; url: string; owner?: string }) {
  const { author, body, createdAt } = message;
  const initials = author.split(/[._-]/).filter(Boolean);
  return (
    <li className="review-message">
      {author && (
        <>
          <span className="review-avatar" data-owner={author === owner} aria-hidden>
            {initials.length > 1 ? initials[0][0] + initials[1][0] : author.slice(0, 2)}
          </span>
          <div className="mb-1 flex flex-wrap items-baseline gap-x-2">
            <strong className="text-ui font-semibold">{author}</strong>
            {createdAt && (
              <time className="text-2xs text-muted-foreground" dateTime={createdAt}>
                {formatRelativeDate(createdAt)}
              </time>
            )}
          </div>
        </>
      )}
      <TaskMarkdown content={body} url={url} compactLinks />
    </li>
  );
}

export function ReviewDiscussion({
  thread,
  owner,
  hidden,
  request,
  url,
  showDiff,
  start,
}: {
  thread: Thread;
  owner?: string;
  hidden: boolean;
  request: ReviewRequest;
  url: string;
  showDiff: (line?: number) => void;
  start: () => void;
}) {
  const client = useQueryClient();
  const [draft, setDraft] = useState("");
  const [editing, edit] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [collapsed, collapse] = useState(false);
  const { line, snippet } = threadLocation(thread);
  const messages = thread.messages?.length ? thread.messages : [{ author: "", body: thread.text }];
  async function send(action: "reply" | "resolve") {
    if (busy || (action === "reply" && !draft.trim())) return;
    wait(true);
    fail("");
    try {
      await api("hosted/inbox/thread", {
        ...request,
        id: thread.id,
        action,
        text: action === "reply" ? draft.trim() : "",
      });
      setDraft("");
      edit(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["review-inbox", "detail", request] }),
        client.invalidateQueries({ queryKey: ["review-inbox", "queue"] }),
        client.invalidateQueries({ queryKey: ["hosted-reviews"] }),
      ]);
    } catch (e) {
      fail(formatHostedError(request.provider, e));
    } finally {
      wait(false);
    }
  }
  return (
    <article className="review-thread" hidden={hidden}>
      <header className="flex items-center gap-1 border-b bg-muted/35 py-1 pr-1.5 pl-3 text-xs">
        {thread.path ? (
          <button
            className="flex min-w-0 items-center gap-1.5 text-left text-primary hover:underline"
            onClick={() => showDiff(line)}
          >
            <FileCode2 className="size-3.5 shrink-0" />
            <span className="break-all font-mono">
              {thread.path}
              {line ? ":" + Math.abs(line) : ""}
            </span>
            {line && line < 0 && <span className="shrink-0 text-muted-foreground">{msg("Old version")}</span>}
          </button>
        ) : (
          <span className="flex items-center gap-1.5 font-medium">
            <MessageSquare className="size-3.5 text-muted-foreground" />
            {msg("General discussion")}
          </span>
        )}
        <span className="ml-auto px-1 text-2xs tabular-nums text-muted-foreground">
          {messages.length > 1 && msg("{{count}} messages", { count: messages.length })}
        </span>
        <TaskIconButton
          label={collapsed ? msg("Expand discussion") : msg("Collapse discussion")}
          onClick={() => collapse(!collapsed)}
        >
          {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </TaskIconButton>
      </header>
      {collapsed ? (
        <button
          className="block w-full truncate px-3 py-2 text-left text-muted-foreground"
          onClick={() => collapse(false)}
        >
          {messages[0].author && (
            <strong className="mr-2 font-medium text-foreground">{messages[0].author}</strong>
          )}
          {messages[0].body}
        </button>
      ) : (
        <>
          {snippet && (
            <details className="border-b bg-muted/20 px-3 py-1.5 text-muted-foreground">
              <summary className="cursor-pointer hover:text-foreground">{msg("Code context")}</summary>
              <pre className="scrollbar-sleek max-h-56 select-text overflow-auto pt-2">{snippet}</pre>
            </details>
          )}
          <ol className="review-conversation">
            {messages.map((message, index) => (
              <Comment key={index} message={message} url={url} owner={owner} />
            ))}
          </ol>
          {error && (
            <p className="px-3 py-1 text-destructive" role="alert">
              {error}
            </p>
          )}
          <div className="review-reply">
            {editing ? (
              <>
                <Textarea
                  autoFocus
                  disabled={busy}
                  className="mb-1 min-h-20 resize-y bg-background p-2 text-ui"
                  aria-label={msg("Reply")}
                  placeholder={msg("Write a reply…")}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void send("reply");
                    } else if (e.key === "Escape") {
                      e.stopPropagation();
                      edit(false);
                    }
                  }}
                />
                <Button size="xs" disabled={busy || !draft.trim()} onClick={() => void send("reply")}>
                  {msg("Send")}
                </Button>
                <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => edit(false)}>
                  {msg("Cancel")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  size="xs"
                  className="text-primary"
                  disabled={busy}
                  onClick={() => edit(true)}
                >
                  <Reply className="size-3.5" /> {msg("Reply")}
                </Button>
                <Button variant="ghost-muted" size="xs" disabled={busy} onClick={() => void send("resolve")}>
                  <CheckCircle2 className="size-3.5" /> {msg("Resolve thread")}
                </Button>
                <span className="ml-auto">
                  <TaskIconButton label={msg("Fix in workspace")} onClick={start}>
                    <GitBranch className="size-3.5" />
                  </TaskIconButton>
                </span>
              </>
            )}
          </div>
        </>
      )}
    </article>
  );
}
