import { memo, useLayoutEffect, useRef, useState } from "react";
import type { DiscussionTarget } from "./review/review-links";
import { ReviewSnippet } from "./review/ReviewChanges";
import { PullReactions } from "./review/PullConversation";
import type { ReviewReaction } from "./review/review-actions";
import { ReviewEditor, useReviewAction } from "./ReviewComment";
import { GitLabPerson } from "./gitlab/GitLabBits";
import type { Task, Participant } from "./data";
import { ReviewSuggestions, type Suggestion } from "./SuggestionBlock";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  MessageSquare,
  Reply,
  RotateCcw,
  MessagesSquare,
} from "lucide-react";
import { msg, t } from "../../shared/i18n/english";
import { plainText } from "../../shared/lib/markdown-text";
import { Textarea } from "../../shared/ui/input";
import { Button } from "../../shared/ui/button";
import { formatRelativeDate } from "./jira/helpers";
import { TaskIconButton, TaskMarkdown } from "./TaskMarkdown";
import type { ReviewRequest } from "./ReviewInbox";
import type { AgentMaterial } from "./gitlab/ReviewAgent";
import { formatHostedError } from "./hosted-error";

type Message = Participant & {
  author: string; body: string; createdAt?: string; suggestions?: Suggestion[];
  url?: string; id?: string; association?: string; bot?: boolean; edited?: boolean; reactions?: ReviewReaction[];
};
export type Thread = {
  id: string;
  context: string;
  text: string;
  path: string;
  line?: number;
  messages?: Message[];
  individual?: boolean;
  resolved?: boolean;
  commentId?: string;
  reviewState?: string;
  canReply?: boolean;
  canResolve?: boolean;
  outdated?: boolean;
  startLine?: number;
};

export function threadLocation(thread: Thread) {
  const match = /^(Old line|Line) (\d+)$/.exec(thread.context);
  const number = thread.line || (match ? Number(match[2]) * (match[1] === "Old line" ? -1 : 1) : 0);
  return {
    line: thread.path && number ? number : undefined,
    snippet: thread.path && !match ? thread.context : "",
  };
}

function Comment({ message, url, owner, item, path, apply, pending, request, reviewState, now }: {
  now: number;
  request: ReviewRequest;
  reviewState?: string;
  message: Message;
  url: string;
  owner?: string;
  item?: Task;
  path: string;
  apply?: (id: number) => void;
  pending?: number;
}) {
  const { author, body, createdAt } = message;
  const initials = author.split(/[._-]/).filter(Boolean);
  return (
    <li className="review-message" data-review-link={message.url} tabIndex={-1}>
      {author && (
        <>
          {item ? (
            <GitLabPerson user={author} item={item} info={message} />
          ) : (
            <span className="review-avatar" data-owner={author === owner} aria-hidden>
              {initials.length > 1 ? initials[0][0] + initials[1][0] : author.slice(0, 2)}
            </span>
          )}
          <div className="review-message-meta mb-1 flex flex-wrap items-baseline gap-x-2">
            <strong className="text-ui font-semibold">{message.name || author}</strong>
            {(message.bot || /^(coderabbitai|dependabot)(\[bot\])?$/i.test(author)) && <span className="pull-tag">{msg("Bot")}</span>}
            {reviewState && <span data-review-state={reviewState}>{
              reviewState === "APPROVED" ? msg("Approved") : reviewState === "CHANGES_REQUESTED" ? msg("Changes requested") : msg("Reviewed")
            }</span>}
            {item && message.name && message.name !== author && (
              <span className="text-xs text-muted-foreground">@{author}</span>
            )}
            {item && author === owner && <span className="gl-author">{msg("Author")}</span>}
            {createdAt && (
              <time className="text-2xs text-muted-foreground" dateTime={createdAt}>
                {formatRelativeDate(createdAt, "en", now)}
              </time>
            )}
            {message.edited && <span className="text-muted-foreground">{msg("Edited")}</span>}
            {message.association === "MEMBER" && <span className="pull-tag">{msg("Member")}</span>}
          </div>
        </>
      )}
      <ReviewSuggestions value={{ path, items: message.suggestions ?? [], apply, pending }}>
        <TaskMarkdown content={body} url={url} compactLinks collapseDetails={/^coderabbitai(\[bot\])?$/i.test(author)} />
      </ReviewSuggestions>
      {request.provider === "GitHub" && message.id && (
        <PullReactions request={request} id={message.id} values={message.reactions} />
      )}
    </li>
  );
}

export const ReviewDiscussion = memo(function ReviewDiscussion({
  thread,
  now,
  reveal,
  owner,
  hidden,
  request,
  url,
  openCode,
  item,
  ask,
}: {
  thread: Thread;
  now: number;
  reveal?: DiscussionTarget;
  owner?: string;
  hidden: boolean;
  request: ReviewRequest;
  url: string;
  openCode: (thread: Thread) => void;
  item?: Task;
  ask: (material: AgentMaterial) => void;
}) {
  const post = useReviewAction(request, thread.id);
  const [draft, setDraft] = useState("");
  const [editing, edit] = useState(false);
  const busy = post.isPending;
  const error = post.error && formatHostedError(request.provider, post.error);
  const [collapsed, collapse] = useState(!!thread.resolved);
  const root = useRef<HTMLElement>(null);
  const shown = useRef<DiscussionTarget | undefined>(undefined);
  useLayoutEffect(() => {
    if (!reveal || shown.current === reveal || hidden || !root.current) return;
    if (collapsed) {
      collapse(false);
      return;
    }
    shown.current = reveal;
    const message = [...root.current.querySelectorAll<HTMLElement>("[data-review-link]")].find((node) =>
      node.dataset.reviewLink === reveal.url);
    const node = message ?? root.current;
    node.scrollIntoView({ block: "center" });
    node.focus({ preventScroll: true });
  }, [reveal, hidden, collapsed]);
  const { line, snippet } = threadLocation(thread);
  const messages = thread.messages?.length ? thread.messages : [{ author: "", body: thread.text }];
  const place = (
    <>
      <FileCode2 className="size-3.5 shrink-0" />
      <span className="break-all font-mono">
        {thread.path}
        {line ? ":" + (thread.startLine && thread.startLine !== Math.abs(line) ? thread.startLine + "–" : "") + Math.abs(line) : ""}
      </span>
      {line && line < 0 && <span className="shrink-0 text-muted-foreground">{msg("Old version")}</span>}
    </>
  );
  function askAgent() {
    const place = thread.path && thread.path + (line ? ":" + Math.abs(line) : "");
    ask({
      label: msg("Discussion"),
      context: [place, thread.context, thread.text].filter(Boolean).join("\n\n"),
      prompt: msg("Review this discussion against the code and suggest a fix."),
    });
  }
  function send(action: "reply" | "resolve" | "reopen") {
    if (busy || (action === "reply" && !draft.trim())) return;
    post.mutate(
      { action, text: action === "reply" ? draft.trim() : "" },
      {
        onSuccess: () => {
          if (action === "reply") {
            setDraft("");
            edit(false);
          } else collapse(action === "resolve");
        },
      },
    );
  }
  return (
    <article
      ref={root}
      className="review-thread"
      tabIndex={-1}
      hidden={hidden}
      data-thread={thread.id}
      data-review-link={collapsed ? messages[0].url : undefined}
      data-individual={thread.individual || undefined}
      data-resolved={thread.resolved || undefined}
      data-open-thread={(!thread.individual && !thread.resolved) || undefined}
    >
      {(!thread.individual || request.provider !== "GitHub" || !!thread.path) && <header className="flex items-center gap-1 border-b bg-muted/35 py-1 pr-1.5 pl-3 text-xs">
        {thread.path ? (
          !thread.outdated ? (
            <button className="flex min-w-0 items-center gap-1.5 text-left text-primary hover:underline" onClick={() => openCode(thread)}>
              {place}
            </button>
          ) : (
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground select-text">{place}</span>
          )
        ) : (
          <span className="flex items-center gap-1.5 font-medium">
            <MessageSquare className="size-3.5 text-muted-foreground" />
            {thread.individual ? t("gitlab.note", "Comment") : msg("General discussion")}
          </span>
        )}
        {thread.outdated && <span className="pull-tag">{msg("Outdated")}</span>}
        <span className="ml-auto px-1 text-2xs tabular-nums text-muted-foreground">
          {thread.resolved
            ? msg("Resolved")
            : messages.length > 1 && msg("{{count}} messages", { count: messages.length })}
        </span>
        <TaskIconButton
          label={collapsed ? msg("Expand discussion") : msg("Collapse discussion")}
          onClick={() => collapse(!collapsed)}
        >
          {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </TaskIconButton>
      </header>}
      {collapsed ? (
        <button
          className="block w-full truncate px-3 py-2 text-left text-muted-foreground"
          onClick={() => collapse(false)}
        >
          {messages[0].author && <strong className="mr-2 font-medium text-foreground">{messages[0].name || messages[0].author}</strong>}
          {plainText(messages[0].body)}
        </button>
      ) : (
        <>
          {snippet && request.provider === "GitHub" ? (
            <ReviewSnippet path={thread.path} patch={snippet} />
          ) : snippet && (
            <details className="border-b bg-muted/20 px-3 py-1.5 text-muted-foreground">
              <summary className="cursor-pointer hover:text-foreground">{msg("Code context")}</summary>
              <pre className="scrollbar-sleek max-h-56 select-text overflow-auto pt-2">{snippet}</pre>
            </details>
          )}
          <ol className="review-conversation">
            {messages.map((message, index) => (
              <Comment
                key={message.id || index}
                message={message}
                now={now}
                request={request}
                reviewState={index === 0 ? thread.reviewState : undefined}
                url={url}
                owner={owner}
                item={item}
                path={thread.path}
                pending={post.isPending && post.variables.action === "apply" ? Number(post.variables.id) : undefined}
                apply={(id) => post.mutate({ action: "apply", id: String(id) })}
              />
            ))}
          </ol>
          {error && (
            <p className="px-3 py-1 text-destructive" role="alert">
              {error}
            </p>
          )}
          <div className="review-reply">
            {item && editing ? (
              <ReviewEditor
                url={url}
                request={request}
                id={thread.id}
                afterPost={() => edit(false)}
                cancel={() => edit(false)}
              />
            ) : editing ? (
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
                {(request.provider === "GitLab" || !thread.individual && thread.canReply !== false) && (
                  <Button variant="ghost" size="xs" className="text-primary" disabled={busy} onClick={() => edit(true)}>
                    <Reply className="size-3.5" /> {msg("Reply")}
                  </Button>
                )}
                {!thread.individual && thread.canResolve !== false && (
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    disabled={busy}
                    onClick={() => send(thread.resolved ? "reopen" : "resolve")}
                  >
                    {thread.resolved ? <RotateCcw /> : <CheckCircle2 />}
                    {thread.resolved ? msg("Reopen thread") : msg("Resolve thread")}
                  </Button>
                )}
                <Button variant="ghost-muted" size="xs" onClick={askAgent}>
                  <MessagesSquare />
                  {msg("Ask agent")}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </article>
  );
});
