import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { msg as en } from "../../../shared/i18n/english";
import { Button } from "../../../shared/ui/button";
import { Textarea } from "../../../shared/ui/input";
import type { MergeSettings } from "../gitlab/MergeSettings";
import type { ReviewRequest } from "../ReviewInbox";
import { lineDraftsKey, setLineDraft, useReviewCommand, type LineDrafts } from "./review-actions";

export function ReviewLineDraft({ id, request, sha, settings, canComment, focus, onFocus }: {
  id: string;
  request: ReviewRequest;
  sha?: string;
  settings?: MergeSettings;
  canComment: boolean;
  focus: boolean;
  onFocus: () => void;
}) {
  const client = useQueryClient();
  const action = useReviewCommand(request);
  const { data: draft } = useQuery({
    queryKey: lineDraftsKey(request),
    queryFn: skipToken,
    gcTime: 60 * 60_000,
    select: useCallback((drafts: LineDrafts) => drafts[id], [id]),
  });
  if (!draft) return null;
  const lab = request.provider === "GitLab";
  const { position } = draft;
  const stale = draft.sha !== sha ||
    (lab && (position?.baseSha !== settings?.baseSha || position?.startSha !== settings?.startSha));
  const blocked = action.busy || !draft.text.trim() || stale || !canComment;
  function submit() {
    if (blocked || !draft) return;
    const common = { expectedSha: draft.sha, path: draft.path, text: draft.text };
    action.submit(
      position
        ? { kind: "inline", ...common, position }
        : { kind: "pull", action: "inline", ...common, reviewLine: draft.line },
    );
  }
  return (
    <div className="review-line-draft">
      <Textarea
        autoFocus={focus}
        onFocus={onFocus}
        rows={3}
        value={draft.text}
        aria-label={en("Line comment")}
        placeholder={en("Write a comment…")}
        disabled={action.busy}
        onChange={(event) => setLineDraft(client, request, id, { ...draft, text: event.target.value })}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            submit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            if (!draft.text.trim()) setLineDraft(client, request, id);
            else event.currentTarget.blur();
          }
        }}
      />
      {stale && (
        <p role="alert">{lab ? en("The merge request changed. Refresh and check the new revision.") : en("The pull request changed. Refresh and check the new revision.")}</p>
      )}
      {action.error && <p role="alert" className="text-destructive">{action.error}</p>}
      <div className="flex justify-end gap-2">
        <Button size="xs" variant="ghost-muted" disabled={action.busy} onClick={() => setLineDraft(client, request, id)}>
          {en("Cancel")}
        </Button>
        <Button size="xs" disabled={blocked} onClick={submit}>{en("Add comment")}</Button>
      </div>
    </div>
  );
}
