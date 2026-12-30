import type { ReactNode } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, MessageSquare, MessagesSquare, RotateCcw } from "lucide-react";
import { msg } from "../../../shared/i18n/english";
import { plainText } from "../../../shared/lib/markdown-text";
import { Button } from "../../../shared/ui/button";
import type { Task } from "../data";
import { GitLabPerson } from "../gitlab/GitLabBits";
import { formatRelativeDate } from "../jira/helpers";
import type { Message, ThreadView } from "../ReviewDiscussion";
import type { ReviewRequest } from "../ReviewInbox";
import { ReviewSuggestions } from "../SuggestionBlock";
import { TaskIconButton, TaskMarkdown } from "../TaskMarkdown";
import { ReviewSnippet } from "./PatchCode";
import { PullReactions } from "./PullConversation";

const associations = () => ({
  OWNER: msg("Owner"),
  MEMBER: msg("Member"),
  COLLABORATOR: msg("Collaborator"),
  CONTRIBUTOR: msg("Contributor"),
}) as Record<string, string>;

function Comment({ message, url, owner, item, path, apply, pending, request, reviewState, now }: {
  now: number;
  request: ReviewRequest;
  reviewState?: string;
  message: Message;
  url: string;
  owner?: string;
  item: Task;
  path: string;
  apply?: (id: number) => void;
  pending?: number;
}) {
  const { author, body, createdAt } = message;
  const association = associations()[message.association ?? ""];
  return (
    <li className="review-message" data-review-link={message.url} tabIndex={-1}>
      {author && (
        <>
          <GitLabPerson user={author} item={item} info={message} />
          <div className="review-message-meta mb-1 flex flex-wrap items-baseline gap-x-2">
            <strong className="text-ui font-semibold">{message.name || author}</strong>
            {(message.bot || /^(coderabbitai|dependabot)(\[bot\])?$/i.test(author)) && <span className="pull-tag">{msg("Bot")}</span>}
            {reviewState && <span data-review-state={reviewState}>{
              reviewState === "APPROVED" ? msg("Approved") : reviewState === "CHANGES_REQUESTED" ? msg("Changes requested") : msg("Reviewed")
            }</span>}
            {message.name && message.name !== author && (
              <span className="text-xs text-muted-foreground">@{author}</span>
            )}
            {createdAt && (
              <time className="text-2xs text-muted-foreground" dateTime={createdAt}>
                {formatRelativeDate(createdAt, "en", now)}
              </time>
            )}
            {message.edited && <span className="text-muted-foreground">{msg("Edited")}</span>}
            {author === owner && <span className="pull-tag">{msg("Author")}</span>}
            {association && <span className="pull-tag">{association}</span>}
          </div>
        </>
      )}
      <ReviewSuggestions value={{ path, items: message.suggestions ?? [], apply, pending }}>
        <TaskMarkdown content={body} url={url} compactLinks collapseDetails={/^coderabbitai(\[bot\])?$/i.test(author)} />
      </ReviewSuggestions>
      {message.id && (
        <PullReactions request={request} id={message.id} values={message.reactions} />
      )}
    </li>
  );
}

export function PullThread({ thread, messages, item, owner, request, now, place, inline, snippet, expanded, onExpand, busy, onReply, onResolve, onAsk, editor, error, apply, pending }: ThreadView & {
  inline?: boolean;
  snippet: string;
}) {
  return (
    <>
      {(inline ? !!thread.resolved : !thread.individual || !!thread.path) && <header className="flex items-center gap-1 border-b bg-muted/35 py-1 pr-1.5 pl-3 text-xs">
        {!inline && (place || (
          <span className="flex items-center gap-1.5 font-medium">
            <MessageSquare className="size-3.5 text-muted-foreground" />
            {msg("General discussion")}
          </span>
        ))}
        {thread.outdated && <span className="pull-tag">{msg("Outdated")}</span>}
        <span className="ml-auto px-1 text-2xs tabular-nums text-muted-foreground">
          {thread.resolved
            ? msg("Resolved")
            : messages.length > 1 && msg("{{count}} messages", { count: messages.length })}
        </span>
        <TaskIconButton
          label={expanded ? msg("Collapse discussion") : msg("Expand discussion")}
          onClick={() => onExpand(!expanded)}
        >
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </TaskIconButton>
      </header>}
      {!expanded ? (
        <button
          className="block w-full truncate px-3 py-2 text-left text-muted-foreground"
          onClick={() => onExpand(true)}
        >
          {messages[0].author && <strong className="mr-2 font-medium text-foreground">{messages[0].name || messages[0].author}</strong>}
          {plainText(messages[0].body)}
        </button>
      ) : (
        <>
          {snippet && <ReviewSnippet path={thread.path} patch={snippet} />}
          <ol className="review-conversation">
            {messages.map((message, index) => (
              <Comment
                key={message.id || index}
                message={message}
                now={now}
                request={request}
                reviewState={index === 0 ? thread.reviewState : undefined}
                url={item.url}
                owner={owner}
                item={item}
                path={thread.path}
                pending={pending}
                apply={apply}
              />
            ))}
          </ol>
          {error && (
            <p className="px-3 py-1 text-destructive" role="alert">
              {error}
            </p>
          )}
          {thread.resolved && thread.resolvedBy && (
            <p className="review-resolved"><CheckCircle2 /><strong>{thread.resolvedBy}</strong> {msg("marked this conversation as resolved")}</p>
          )}
          <div className="review-reply">
            {editor || (
              <>
                {!thread.individual && thread.canReply !== false && (
                  <button type="button" className="review-reply-field" aria-label={msg("Reply")} disabled={busy} onClick={onReply}>
                    {msg("Reply…")}
                  </button>
                )}
                {!thread.individual && thread.canResolve !== false && (
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy}
                    onClick={onResolve}
                  >
                    {thread.resolved ? <RotateCcw /> : <CheckCircle2 />}
                    {thread.resolved ? msg("Reopen thread") : msg("Resolve thread")}
                  </Button>
                )}
                <Button variant="ghost-muted" size="xs" onClick={onAsk}>
                  <MessagesSquare />
                  {msg("Ask agent")}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}
