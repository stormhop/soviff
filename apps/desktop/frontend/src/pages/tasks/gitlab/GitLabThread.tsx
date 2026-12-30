import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, CircleCheck, Ellipsis, ExternalLink, Link2, MessagesSquare, Reply, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { reportError } from "../../../shared/api/activity";
import { api } from "../../../shared/api/client";
import { msg } from "../../../shared/i18n/english";
import { copyText } from "../../../shared/lib/clipboard";
import { Button } from "../../../shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../shared/ui/dropdown-menu";
import { browse, type Task } from "../data";
import { formatHostedError } from "../hosted-error";
import { formatRelativeDate } from "../jira/helpers";
import type { Message, ThreadView } from "../ReviewDiscussion";
import type { Detail, ReviewRequest } from "../ReviewInbox";
import { ReactionBar, ReactionPicker, type ItemReaction } from "../review/ReactionBar";
import { ReviewSuggestions } from "../SuggestionBlock";
import { TaskIconButton, TaskMarkdown } from "../TaskMarkdown";
import { GitLabAvatar, GitLabPerson } from "./GitLabBits";
import { reactionEmoji } from "./merge-card";

const roles = new Set(["Guest", "Planner", "Reporter", "Developer", "Maintainer", "Owner"]);

function useNoteReaction(request: ReviewRequest, note: string) {
  const client = useQueryClient();
  const key = ["review-inbox", "detail", request];
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: ({ name, mine }: { name: string; mine: boolean }) =>
      api<ItemReaction[]>("hosted/inbox/reaction", { ...request, entityId: note, action: mine ? "remove" : "add", id: name }),
    onSuccess: async (awards) => {
      await client.cancelQueries({ queryKey: key });
      client.setQueriesData<Detail>({ queryKey: key }, (detail) => detail && {
        ...detail,
        comments: detail.comments?.map((thread) =>
          thread.messages?.some((message) => message.id === note)
            ? { ...thread, messages: thread.messages.map((message) => (message.id === note ? { ...message, awards } : message)) }
            : thread) ?? null,
      });
    },
    onError: () => void client.invalidateQueries({ queryKey: key }),
  });
}

type NoteProps = {
  message: Message;
  item: Task;
  owner?: string;
  path: string;
  request: ReviewRequest;
  now: number;
  apply: (id: number) => void;
  pending?: number;
};

function Note({ message, item, owner, path, request, now, apply, pending, resolution, tools, onAsk }: NoteProps & {
  resolution?: ReactNode;
  tools?: ReactNode;
  onAsk?: () => void;
}) {
  const { author, awards, body, createdAt, id = "", role, url } = message;
  const react = useNoteReaction(request, id);
  const toggle = (name: string, mine: boolean) => react.mutate({ name, mine });
  return (
    <>
      <GitLabPerson user={author} item={item} info={message} />
      <div className="gl-note-head">
        <div className="gl-note-by">
          <strong>{message.name || author}</strong>
          {message.name && message.name !== author && <span>@{author}</span>}
          {createdAt && <time dateTime={createdAt}>{formatRelativeDate(createdAt, "en", now)}</time>}
        </div>
        <div className="gl-note-tools">
          {author === owner && <span className="gl-author">{msg("Author")}</span>}
          {role && roles.has(role) && <span className="gl-author">{role}</span>}
          {tools}
          {awards && id && (
            <ReactionPicker
              faces={reactionEmoji}
              busy={react.isPending}
              onPick={(name) => toggle(name, !!awards.find((award) => award.name === name)?.mine)}
            />
          )}
          {(url || onAsk) && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button size="icon-xs" variant="ghost-muted" aria-label={msg("Comment actions")}><Ellipsis /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {onAsk && <DropdownMenuItem onSelect={onAsk}><MessagesSquare />{msg("Ask agent")}</DropdownMenuItem>}
                {onAsk && url && <DropdownMenuSeparator />}
                {url && (
                  <>
                    <DropdownMenuItem onSelect={() => void copyText(url).then(() => toast.success(msg("Link copied")), reportError)}>
                      <Link2 />{msg("Copy link")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void browse(url).catch(reportError)}>
                      <ExternalLink />{msg("Open in {{provider}}", { provider: request.provider })}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
      {resolution}
      <ReviewSuggestions value={{ path, items: message.suggestions ?? [], apply, pending }}>
        <TaskMarkdown content={body} url={item.url} compactLinks />
      </ReviewSuggestions>
      {!!awards?.length && (
        <ReactionBar
          values={awards}
          faces={reactionEmoji}
          busy={react.isPending}
          onToggle={toggle}
        />
      )}
      {react.error && <p role="alert" className="mt-2 text-xs text-destructive">{formatHostedError(request.provider, react.error)}</p>}
    </>
  );
}

export function GitLabThread({ thread, messages, place, expanded, onExpand, busy, onReply, onResolve, onAsk, editor, error, ...shared }: ThreadView) {
  const [first, ...replies] = messages;
  const last = replies.at(-1);
  const { item, now } = shared;
  const canResolve = !thread.individual && thread.canResolve !== false;
  const resolveLabel = thread.resolved ? msg("Reopen thread") : msg("Resolve thread");
  const people = [...new Map(replies.map((reply) => [reply.author, reply])).values()].slice(-3);
  const open = expanded || !!editor;
  return (
    <>
      {place && <div className="gl-thread-place">{place}</div>}
      <div className="review-message gl-note" data-review-link={first.url} tabIndex={-1}>
        <Note
          {...shared}
          message={first}
          path={thread.path}
          onAsk={onAsk}
          resolution={thread.resolved && (
            <p className="gl-note-resolved">
              {msg("Resolved")}
              {thread.resolvedAt && <time dateTime={thread.resolvedAt}> {formatRelativeDate(thread.resolvedAt, "en", now)}</time>}
              {thread.resolvedBy && <> {msg("by")} <strong>{thread.resolvedBy}</strong></>}
            </p>
          )}
          tools={
            <>
              {canResolve && (
                <span className="gl-resolve" data-resolved={thread.resolved || undefined}>
                  <TaskIconButton label={resolveLabel} disabled={busy} onClick={onResolve}><CircleCheck /></TaskIconButton>
                </span>
              )}
              <TaskIconButton label={msg("Reply to comment")} disabled={busy} onClick={onReply}><Reply /></TaskIconButton>
            </>
          }
        />
      </div>
      {last && (
        <button type="button" className="gl-replies" aria-expanded={open} disabled={!!editor} onClick={() => onExpand(!expanded)}>
          {open ? <ChevronDown /> : <ChevronRight />}
          {open ? (
            <span className="gl-replies-count">{msg("Collapse replies")}</span>
          ) : (
            <>
              <span className="gl-people">
                {people.map((reply) => (
                  <span key={reply.author} className="gl-person">
                    <GitLabAvatar user={reply.author} name={reply.name || reply.author} url={item.url} avatar={reply.avatarUrl || item.participants?.[reply.author]?.avatarUrl} />
                  </span>
                ))}
              </span>
              <span className="gl-replies-count">{msg("{{count}} replies", { count: replies.length, defaultValue_one: "{{count}} reply" })}</span>
              <span className="gl-replies-last">
                {msg("Last reply by")} <strong>{last.name || last.author}</strong>
                {last.createdAt && <time dateTime={last.createdAt}> {formatRelativeDate(last.createdAt, "en", now)}</time>}
              </span>
            </>
          )}
        </button>
      )}
      {last && open && (
        <ol className="gl-thread-replies">
          {replies.map((reply, index) => (
            <li key={reply.id || index} className="review-message gl-note" data-review-link={reply.url} tabIndex={-1}>
              <Note {...shared} message={reply} path={thread.path} />
            </li>
          ))}
        </ol>
      )}
      {editor ? <div className="review-reply">{editor}</div> : expanded && !thread.individual && (
        <div className="review-reply">
          <button type="button" className="review-reply-field" aria-label={msg("Reply")} disabled={busy} onClick={onReply}>{msg("Reply…")}</button>
          {canResolve && (
            <Button variant="outline" size="xs" disabled={busy} onClick={onResolve}>
              {thread.resolved ? <RotateCcw /> : <CircleCheck />}
              {resolveLabel}
            </Button>
          )}
        </div>
      )}
      {error && <p className="px-3 py-1 text-destructive" role="alert">{error}</p>}
    </>
  );
}
