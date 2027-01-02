import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileCode2 } from "lucide-react";
import { msg } from "../../shared/i18n/english";
import type { Task, Participant } from "./data";
import { GitLabThread } from "./gitlab/GitLabThread";
import type { AgentMaterial } from "./gitlab/ReviewAgent";
import { formatHostedError } from "./hosted-error";
import { PullThread } from "./review/PullThread";
import type { ItemReaction } from "./review/ReactionBar";
import type { ReviewReaction } from "./review/review-actions";
import type { DiscussionTarget } from "./review/review-links";
import { discussionKey, ReviewEditor, useReviewAction } from "./ReviewComment";
import type { ReviewRequest } from "./ReviewInbox";
import type { Suggestion } from "./SuggestionBlock";
import { threadLocation } from "./thread-location";

export type Message = Participant & {
  author: string; body: string; createdAt?: string; suggestions?: Suggestion[];
  url?: string; id?: string; association?: string; bot?: boolean; edited?: boolean; reactions?: ReviewReaction[];
  awards?: ItemReaction[]; role?: string;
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
  resolvedBy?: string;
  resolvedAt?: string;
  commentId?: string;
  reviewState?: string;
  canReply?: boolean;
  canResolve?: boolean;
  outdated?: boolean;
  startLine?: number;
};

export type ThreadView = {
  thread: Thread;
  messages: Message[];
  item: Task;
  owner?: string;
  request: ReviewRequest;
  now: number;
  place?: ReactNode;
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  busy: boolean;
  onReply: () => void;
  onResolve: () => void;
  onAsk: () => void;
  editor?: ReactNode;
  error?: ReactNode;
  apply: (id: number) => void;
  pending?: number;
};

export const ReviewDiscussion = memo(function ReviewDiscussion({
  thread,
  now,
  reveal,
  owner,
  hidden,
  inline,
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
  hidden?: boolean;
  inline?: boolean;
  request: ReviewRequest;
  url: string;
  openCode?: (thread: Thread) => void;
  item: Task;
  ask: (material: AgentMaterial) => void;
}) {
  const post = useReviewAction(request, thread.id);
  const lab = request.provider === "GitLab";
  const client = useQueryClient();
  const [editing, edit] = useState(() => !openCode && !!client.getQueryData<string>(discussionKey(request, thread.id)));
  const asked = useRef(false);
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
  function resolve() {
    if (busy) return;
    const action = thread.resolved ? "reopen" : "resolve";
    post.mutate({ action }, { onSuccess: () => collapse(action === "resolve") });
  }
  function reply() {
    asked.current = true;
    edit(true);
  }
  const editor = editing && (
    <ReviewEditor
      url={url}
      request={request}
      id={thread.id}
      focus={asked.current}
      afterPost={() => {
        edit(false);
        collapse(false);
      }}
      cancel={() => edit(false)}
    />
  );
  const apply = (id: number) => post.mutate({ action: "apply", id: String(id) });
  const pending = post.isPending && post.variables.action === "apply" ? Number(post.variables.id) : undefined;
  const placement = thread.path && (openCode && !thread.outdated ? (
    <button className="flex min-w-0 items-center gap-1.5 text-left text-primary hover:text-foreground" onClick={() => openCode(thread)}>
      {place}
    </button>
  ) : (
    <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground select-text">{place}</span>
  ));
  const view = {
    thread,
    messages,
    item,
    owner,
    request,
    now,
    expanded: !collapsed,
    onExpand: (next: boolean) => collapse(!next),
    busy,
    onReply: reply,
    onResolve: resolve,
    onAsk: askAgent,
    editor,
    error,
    apply,
    pending,
  };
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
      {lab ? (
        <div className="gl-thread-card"><GitLabThread {...view} place={!inline && placement} /></div>
      ) : (
        <PullThread {...view} place={placement} inline={inline} snippet={inline ? "" : snippet} />
      )}
    </article>
  );
});
