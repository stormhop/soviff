import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Copy,
  MessageSquare,
  Trash2,
  X,
} from "lucide-react";
import { PanelResize } from "../../../shared/ui/PanelResize";
import type {
  Comment,
  CommentAnchor,
  Diff,
  Notes,
  Snapshot,
} from "../../../entities/diff/model/types";

type ReviewPanelProps = {
  snapshot: Snapshot | null;
  diff: Diff | null;
  selected: string;
  notes: Notes;
  comments: Comment[];
  activeComments: Comment[];
  anchor: CommentAnchor | null;
  draft: string;
  busy: boolean;
  saved: string;
  onChangeSummary: (summary: string) => void;
  onChangeDraft: (draft: string) => void;
  onCancelAnchor: () => void;
  onAddComment: () => void;
  onToggleResolve: (id: string) => void;
  onDeleteComment: (id: string) => void;
  onSelectFile: (path: string) => void;
  onRetrySave: () => void;
  onCopyFeedback: () => void;
  onExportMarkdown: () => void;
};

export function ReviewPanel({
  snapshot,
  diff,
  selected,
  notes,
  comments,
  activeComments,
  anchor,
  draft,
  busy,
  saved,
  onChangeSummary,
  onChangeDraft,
  onCancelAnchor,
  onAddComment,
  onToggleResolve,
  onDeleteComment,
  onSelectFile,
  onRetrySave,
  onCopyFeedback,
  onExportMarkdown,
}: ReviewPanelProps) {
  return (
    <aside className="review-panel">
      <PanelResize side="right" />
      <div className="review-title">
        <span>
          <MessageSquare size={15} />
          Review
        </span>
        <span className="pill">{activeComments.length} open</span>
      </div>
      <div className="review-scroll">
        <div className="summary-section">
          <label htmlFor="summary">Review summary</label>
          <textarea
            id="summary"
            aria-label="Review summary"
            placeholder="What stands out? Leave an overall note…"
            disabled={!snapshot || busy}
            value={notes.summary}
            onChange={(e) => onChangeSummary(e.target.value)}
          />
        </div>
        <div className="comments-heading">
          <span>File comments</span>
          <span>{comments.length}</span>
        </div>
        {anchor && (
          <div className="composer">
            <div className="comment-location">
              <MessageSquare size={12} />
              {anchor.side === "old" ? "Old" : "New"} line {anchor.line}
              <button
                className="icon-button"
                aria-label="Cancel comment"
                onClick={onCancelAnchor}
              >
                <X size={13} />
              </button>
            </div>
            <pre>{anchor.quote}</pre>
            {diff && diff.hash !== anchor.hash && (
              <small className="stale-label">
                This line is from the previous diff.
              </small>
            )}
            <textarea
              autoFocus
              aria-label="Comment"
              placeholder="Describe the change you’d like…"
              value={draft}
              onChange={(e) => onChangeDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") onAddComment();
              }}
            />
            <button
              className="button primary"
              disabled={!draft.trim() || busy}
              onClick={onAddComment}
            >
              Add comment
              <ArrowUpRight size={14} />
            </button>
          </div>
        )}
        {comments.length ? (
          comments.map((c) => (
            <article
              key={c.id}
              id={`comment-${c.id}`}
              tabIndex={-1}
              className={`comment ${c.resolved ? "resolved" : ""}`}
            >
              <div className="comment-location">
                <span className="avatar">Y</span>
                <strong>You</strong>
                <span>
                  {c.side === "old" ? "−" : "+"}
                  {c.line}
                </span>
                <button
                  className="icon-button"
                  aria-label={c.resolved ? "Reopen comment" : "Resolve comment"}
                  disabled={busy}
                  onClick={() => onToggleResolve(c.id)}
                >
                  <Check size={14} />
                </button>
                <button
                  className="icon-button"
                  aria-label="Delete comment"
                  disabled={busy}
                  onClick={() => onDeleteComment(c.id)}
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <pre>{c.quote}</pre>
              <p>{c.body}</p>
              {c.resolved && <small className="resolved-label">Resolved</small>}
              {diff && c.hash !== diff.hash && (
                <small className="stale-label">
                  File changed since this comment
                </small>
              )}
            </article>
          ))
        ) : !anchor ? (
          <div className="comments-empty">
            <span className="comment-illustration">
              <MessageSquare size={22} />
              <span>+</span>
            </span>
            <strong>No comments on this file</strong>
            <p>Click a line number to add a review comment.</p>
          </div>
        ) : null}

        {notes.comments.some((c) => c.path !== selected && !c.resolved) && (
          <div className="other-comments">
            <div className="comments-heading">Other files</div>
            {[
              ...new Set(
                activeComments
                  .filter((c) => c.path !== selected)
                  .map((c) => c.path),
              ),
            ].map((p) => (
              <button
                key={p}
                disabled={!snapshot?.files.some((f) => f.path === p)}
                onClick={() => onSelectFile(p)}
              >
                <MessageSquare size={12} />
                <span>{p}</span>
                <ChevronRight size={12} />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="review-bottom">
        <span className={saved === "Save failed" ? "save-error" : ""}>
          <i />
          {saved}
          {saved === "Save failed" && (
            <button onClick={onRetrySave}>Retry save</button>
          )}
        </span>
        <button
          className="button copy-feedback"
          onClick={onCopyFeedback}
          disabled={!snapshot}
        >
          <Copy size={14} /> Copy feedback
          {activeComments.length > 0 && (
            <span className="button-count">{activeComments.length}</span>
          )}
        </button>
        <button
          className="export-button"
          disabled={!snapshot}
          onClick={onExportMarkdown}
        >
          Export review as Markdown
          <ArrowUpRight size={13} />
        </button>
      </div>
    </aside>
  );
}
