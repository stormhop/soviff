import { useRef, useState } from "react";
import { skipToken, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bold, Code, Eye, Italic, Link2, PenLine, TextQuote } from "lucide-react";
import { msg } from "../../shared/i18n/english";
import { api } from "../../shared/api/client";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { Button } from "../../shared/ui/button";
import { Textarea } from "../../shared/ui/input";
import { TaskIconButton, TaskMarkdown } from "./TaskMarkdown";
import { formatHostedError } from "./hosted-error";
import type { ReviewRequest } from "./ReviewInbox";

type Operation = "comment" | "discuss" | "reply" | "resolve" | "reopen" | "apply";
type Action = { action: Operation; text?: string; id?: string };

function discussionKey(request: ReviewRequest, id: string, issue?: boolean) {
  return [issue ? "issue-comment" : "review-discussion", request, id];
}

export function useReviewAction(request: ReviewRequest, id = "", issue = false) {
  const client = useQueryClient();
  const key = discussionKey(request, id, issue);
  return useMutation({
    mutationKey: key,
    mutationFn: ({ action, text = "", id: target = id }: Action) =>
      api(issue ? "hosted/inbox/issue/comment" : "hosted/inbox/thread", { ...request, id: target, action, text }),
    retry: false,
    networkMode: "always",
    onSuccess: async (_, action) => {
      if (action.text) {
        client.setQueryData<string>(key, (draft) => (draft?.trim() === action.text ? "" : draft));
      }
      if (issue) {
        await Promise.all([
          client.invalidateQueries({ queryKey: ["task-comments", request] }),
          client.invalidateQueries({ queryKey: ["tasks", { provider: request.provider, spaceId: request.spaceId }] }),
        ]);
        return;
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: ["review-inbox", "detail", request] }),
        client.invalidateQueries({ queryKey: ["review-inbox", "queue"] }),
        client.invalidateQueries({ queryKey: ["hosted-reviews"] }),
      ]);
    },
  });
}

export function ReviewEditor({
  url,
  request,
  id = "",
  cancel,
  afterPost,
  issue = false,
}: {
  issue?: boolean;
  url: string;
  request: ReviewRequest;
  id?: string;
  cancel?: () => void;
  afterPost?: () => void;
}) {
  const [preview, show] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const client = useQueryClient();
  const key = discussionKey(request, id, issue);
  const [typed, setTyped] = useState<string>();
  const { data: restored } = useQuery<string>({
    queryKey: key,
    queryFn: skipToken,
    gcTime: 60 * 60_000,
  });
  const draft = typed ?? restored ?? "";
  const post = useReviewAction(request, id, issue);
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const change = (text: string) => {
    show(false);
    setTyped(text);
    client.setQueryData(key, text);
  };
  const submit = (asThread = false) => {
    if (!draft.trim() || client.isMutating({ mutationKey: key })) return;
    const action = id ? "reply" : asThread ? "discuss" : "comment";
    post.mutate(
      { action, text: draft.trim() },
      {
        onSuccess: () => {
          setTyped(undefined);
          show(false);
          afterPost?.();
        },
      },
    );
  };
  const format = (open: string, close = open) => {
    const node = input.current;
    if (!node || busy) return;
    const { selectionStart: from, selectionEnd: to } = node;
    const selected = draft.slice(from, to);
    const inside = open === "> " ? selected.replaceAll("\n", "\n> ") : selected;
    change(draft.slice(0, from) + open + inside + close + draft.slice(to));
    requestAnimationFrame(() => {
      if (!node.isConnected) return;
      node.focus();
      node.setSelectionRange(from + open.length, from + open.length + inside.length);
    });
  };
  return (
    <div className="gl-editor">
      <div className="gl-editor-modes">
        <Button type="button" size="xs" variant="ghost-muted" aria-pressed={!preview} onClick={() => show(false)}>
          <PenLine />
          {msg("Write")}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-pressed={preview}
          disabled={!draft.trim()}
          onClick={() => show(true)}
        >
          <Eye />
          {msg("Preview")}
        </Button>
        {!preview && (
          <div className="ml-auto flex" role="group" aria-label={msg("Format comment")}>
            <TaskIconButton disabled={busy} label={msg("Bold")} onClick={() => format("**")}>
              <Bold />
            </TaskIconButton>
            <TaskIconButton disabled={busy} label={msg("Italic")} onClick={() => format("_")}>
              <Italic />
            </TaskIconButton>
            <TaskIconButton disabled={busy} label={msg("Inline code")} onClick={() => format("`")}>
              <Code />
            </TaskIconButton>
            <TaskIconButton disabled={busy} label={msg("Quote")} onClick={() => format("> ", "")}>
              <TextQuote />
            </TaskIconButton>
            <TaskIconButton disabled={busy} label={msg("Insert link")} onClick={() => format("[", "](https://)")}>
              <Link2 />
            </TaskIconButton>
          </div>
        )}
      </div>
      {preview && draft.trim() ? (
        <div className="gl-preview">
          <TaskMarkdown url={url} content={draft} compactLinks />
        </div>
      ) : (
        <Textarea
          ref={input}
          autoFocus={!!id}
          disabled={busy}
          aria-label={id ? msg("Reply") : msg("Comment")}
          placeholder={id ? msg("Write a reply…") : msg("Write a comment…")}
          rows={3}
          value={draft}
          onChange={(event) => change(event.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
              const key = e.key.toLowerCase();
              if (key !== "enter" && key !== "b" && key !== "i") return;
              e.preventDefault();
              if (key === "enter") submit();
              else format(key === "b" ? "**" : "_");
            } else if (e.key === "Escape" && cancel) {
              e.stopPropagation();
              cancel();
            }
          }}
        />
      )}
      <div className="gl-editor-actions">
        {!id && !issue && request.provider === "GitHub" && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" variant="outline" disabled={busy} className="mr-auto">@coderabbitai</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {["review", "full review", "summary"].map((command) => (
                <DropdownMenuItem key={command} onSelect={() => {
                  change([draft.trimEnd(), "@coderabbitai " + command].filter(Boolean).join("\n\n"));
                  requestAnimationFrame(() => input.current?.focus());
                }}>@coderabbitai {command}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button size="xs" disabled={busy || !draft.trim()} onClick={() => submit()}>
          {id ? msg("Send") : msg("Comment")}
        </Button>
        {!id && !issue && request.provider === "GitLab" && (
          <Button size="xs" variant="outline" disabled={busy || !draft.trim()} onClick={() => submit(true)}>
            {msg("Start a thread")}
          </Button>
        )}
        {cancel && (
          <Button size="xs" variant="ghost-muted" disabled={busy} onClick={cancel}>
            {msg("Cancel")}
          </Button>
        )}
      </div>
      {post.error && (
        <p role="alert" className="mt-2 text-destructive">
          {formatHostedError(request.provider, post.error)}
        </p>
      )}
    </div>
  );
}

export function ReviewComment({ url, request, issue }: { url: string; request: ReviewRequest; issue?: boolean }) {
  return (
    <div className="gl-new-comment">
      {request.provider === "GitHub" && <h3>{msg("Add a comment")}</h3>}
      <ReviewEditor url={url} request={request} issue={issue} />
    </div>
  );
}
