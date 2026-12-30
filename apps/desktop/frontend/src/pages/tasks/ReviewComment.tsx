import { useState } from "react";
import { skipToken, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { msg } from "../../shared/i18n/english";
import { api } from "../../shared/api/client";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { Button } from "../../shared/ui/button";
import { MarkdownEditor } from "./MarkdownEditor";
import { formatHostedError } from "./hosted-error";
import type { ReviewRequest } from "./ReviewInbox";

type Operation = "comment" | "discuss" | "reply" | "resolve" | "reopen" | "apply";
type Action = { action: Operation; text?: string; id?: string };

export function discussionKey(request: ReviewRequest, id: string, issue?: boolean) {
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
  focus = true,
}: {
  focus?: boolean;
  issue?: boolean;
  url: string;
  request: ReviewRequest;
  id?: string;
  cancel?: () => void;
  afterPost?: () => void;
}) {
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
          afterPost?.();
        },
      },
    );
  };
  return (
    <div className="w-full min-w-0">
      <MarkdownEditor
        url={url}
        value={draft}
        onChange={change}
        autoFocus={!!id && focus}
        disabled={busy}
        label={id ? msg("Reply") : msg("Comment")}
        placeholder={id ? msg("Write a reply…") : msg("Write a comment…")}
        onSubmit={() => submit()}
        onCancel={cancel}
        tools={(edit) =>
          !id && !issue && request.provider === "GitHub" && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="xs" variant="outline" disabled={busy}>@coderabbitai</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {["review", "full review", "summary"].map((command) => (
                  <DropdownMenuItem key={command} onSelect={() => edit([draft.trimEnd(), "@coderabbitai " + command].filter(Boolean).join("\n\n"))}>
                    @coderabbitai {command}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      >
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
        <Button size="xs" disabled={busy || !draft.trim()} onClick={() => submit()}>
          {id ? msg("Send") : msg("Comment")}
        </Button>
      </MarkdownEditor>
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
      <ReviewEditor url={url} request={request} issue={issue} />
    </div>
  );
}
