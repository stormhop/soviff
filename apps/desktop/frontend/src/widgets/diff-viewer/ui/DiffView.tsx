import { useMemo, useState } from "react";
import type {
  Comment,
  Diff,
  Line,
  LineEditTarget,
  CommentAnchor,
  Query,
} from "../../../entities/diff/model/types";
import { Kbd } from "../../../shared/ui/Kbd";
import { Button, IconButton } from "../../../shared/ui/Primitives";
import { Icon } from "../../../shared/ui/Icon";
import { InlineLineEditor } from "../../../features/inline-edit/ui/InlineLineEditor";
import { buildSplitPairs, computeHunkIntraline, groupDiffHunks, renderDiffCode } from "../lib/highlight";

export type DiffContentProps = {
  wrapLines: boolean;
  diffBusy: boolean;
  diff: Diff | null;
  lineEdit: LineEditTarget | null;
  query: Query;
  onSetLineEdit: (target: LineEditTarget | null) => void;
  onLineEditSaved: (msg: string) => void;
  layout: "unified" | "split";
  comments: Comment[];
  anchor: CommentAnchor | null;
  onStartComment: (line: Line, side: "old" | "new") => void;
  draft: string;
  onChangeDraft: (value: string) => void;
  onCancelAnchor: () => void;
  onAddComment: () => void;
  onToggleResolve: (id: string) => void;
  onDeleteComment: (id: string) => void;
};

type Props = DiffContentProps & {
  repo: string;
  selectedEntry: { path: string };
  mutable: boolean;
  gitBusy: boolean;
  stageHunk: (index: number) => void;
  discardHunk: (index: number) => void;
  refreshGit: () => void;
};

export function DiffView(props: Props) {
  const { repo, selectedEntry, mutable, gitBusy, stageHunk, discardHunk, refreshGit } = props;
  const [page, setPage] = useState(0);
  const pageSize = 400;
  const hunks = useMemo(
    () =>
      groupDiffHunks(props.diff?.lines || []).map((h) => ({
        ...h,
        pairs: props.layout === "split" ? buildSplitPairs(h.lines) : undefined,
      })),
    [props.diff, props.layout],
  );
  const total = hunks.reduce((n, h) => n + (h.pairs?.length ?? h.lines.length), 0);
  let offset = 0;
  return (
    <div
      className={[`review-code-scroll scroll ${props.wrapLines ? "wrap" : ""}`, "fill-space"]
        .filter(Boolean)
        .join(" ")}
    >
      {props.diffBusy && !props.diff ? (
        <div className="skel-diff" role="status" aria-label="Loading diff">
          {["44%", "78%", "66%", "88%", "54%", "72%", "40%"].map((w, i) => (
            <span key={i} className="skel skel-line-height" style={{ width: w }} />
          ))}
        </div>
      ) : props.diff?.binary ? (
        <div className="faint binary-message">Binary file changed.</div>
      ) : (
        <div className="dtable">
          {props.diff?.metadata?.map((line,i) => <div key={i} className="faint binary-message">{line}</div>)}
          {total > pageSize && (
            <nav aria-label="Diff pages">
              <Button disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </Button>{" "}
              {page + 1} / {Math.ceil(total / pageSize)}{" "}
              <Button disabled={(page + 1) * pageSize >= total} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </nav>
          )}
          {hunks.map((hunk) => {
            const rows = hunk.pairs?.length ?? hunk.lines.length;
            const start = Math.max(0, page * pageSize - offset);
            offset += rows;
            const end = rows + Math.min(0, (page + 1) * pageSize - offset);
            if (end <= start) return null;
            const intraline = computeHunkIntraline(hunk.lines);
            const editableLines = hunk.lines.filter(
              (l) => l.new > 0 && (l.kind === "add" || l.kind === "context"),
            );
            const isEditingHunk = Boolean(
              props.lineEdit &&
              props.lineEdit.path === selectedEntry.path &&
              hunk.lines.some((l) => l.new === props.lineEdit?.start),
            );
            return (
              <div key={hunk.index} className="hunk">
                <div className="hunk-head">
                  <span className="ctx">{hunk.header}</span>
                  <span className="acts">
                    {props.diff?.canEdit && editableLines.length > 0 && !isEditingHunk && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const firstNew = editableLines[0].new;
                          const lastNew = editableLines[editableLines.length - 1].new;
                          props.onSetLineEdit({
                            repo,
                            mode: props.query.mode,
                            path: selectedEntry.path,
                            start: firstNew,
                            rangeEnd: lastNew,
                            blankLine: false,
                          });
                        }}
                      >
                        <Icon name="pencil" size={12} />
                        Edit
                      </Button>
                    )}
                    {mutable && (
                      <>
                        <Button size="sm" disabled={gitBusy} onClick={() => void stageHunk(hunk.index)}>
                          {props.query.mode === "staged" ? "Unstage" : "Stage"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={gitBusy || !props.diff?.hash}
                          onClick={() => void discardHunk(hunk.index)}
                        >
                          Discard
                        </Button>
                      </>
                    )}
                  </span>
                </div>

                <div className={isEditingHunk ? "" : "review-lines"}>
                  {isEditingHunk && props.lineEdit ? (
                    <InlineLineEditor
                      repo={repo}
                      mode={props.query.mode}
                      base={props.query.base}
                      head={props.query.head}
                      path={selectedEntry.path}
                      hash={props.diff?.hash || ""}
                      start={props.lineEdit.start}
                      rangeEnd={props.lineEdit.rangeEnd}
                      blankLine={props.lineEdit.blankLine}
                      onCancel={() => props.onSetLineEdit(null)}
                      onSaved={(msg) => {
                        props.onSetLineEdit(null);
                        props.onLineEditSaved(msg);
                        void refreshGit();
                      }}
                    />
                  ) : hunk.pairs ? (
                    hunk.pairs.slice(start, end).map(([left, right], rIdx) => {
                      const leftComments = left
                        ? props.comments.filter((c) => !c.resolved && c.line === left.old && c.side === "old")
                        : [];
                      const rightComments = right
                        ? props.comments.filter(
                            (c) => !c.resolved && c.line === right.new && c.side === "new",
                          )
                        : [];
                      const rowComments = [...leftComments, ...rightComments];
                      const leftDraft = Boolean(
                        left && props.anchor && props.anchor.line === left.old && props.anchor.side === "old",
                      );
                      const rightDraft = Boolean(
                        right &&
                        props.anchor &&
                        props.anchor.line === right.new &&
                        props.anchor.side === "new",
                      );
                      const isDraft = leftDraft || rightDraft;
                      const isSel = rowComments.length > 0 || isDraft;
                      return (
                        <div key={rIdx}>
                          <div className={`dsplit ${isSel ? "sel" : ""}`}>
                            <div
                              className={`side ${!left ? "e" : left.kind === "delete" ? "d" : ""} ${leftComments.length || leftDraft ? "sel-side" : ""}`}
                            >
                              <span className="ln" onClick={() => left && props.onStartComment(left, "old")}>
                                {left?.old || ""}
                              </span>
                              <span className="sg">{left?.kind === "delete" ? "−" : ""}</span>
                              <span className="code">
                                {left ? renderDiffCode(left.text, left.kind, intraline.get(left)) : null}
                              </span>
                              {left && left.kind === "delete" && (
                                <button
                                  type="button"
                                  className="add-c"
                                  aria-label="Comment on deleted line"
                                  onClick={() => props.onStartComment(left, "old")}
                                >
                                  <Icon name="plus" size={12} />
                                </button>
                              )}
                            </div>
                            <div
                              className={`side ${!right ? "e" : right.kind === "add" ? "a" : ""} ${rightComments.length || rightDraft ? "sel-side" : ""}`}
                            >
                              <span
                                className="ln"
                                onClick={() => right && props.onStartComment(right, "new")}
                              >
                                {right?.new || ""}
                              </span>
                              <span className="sg">{right?.kind === "add" ? "+" : ""}</span>
                              <span className="code">
                                {right ? renderDiffCode(right.text, right.kind, intraline.get(right)) : null}
                              </span>
                              {right && (
                                <button
                                  type="button"
                                  className="add-c"
                                  aria-label="Comment"
                                  onClick={() => props.onStartComment(right, "new")}
                                >
                                  <Icon name="plus" size={12} />
                                </button>
                              )}
                            </div>
                          </div>
                          {(rowComments.length > 0 || isDraft) && (
                            <InlineCommentBlock
                              comments={rowComments}
                              isDraft={isDraft}
                              draft={props.draft}
                              onChangeDraft={props.onChangeDraft}
                              onCancel={props.onCancelAnchor}
                              onSave={props.onAddComment}
                              onResolve={props.onToggleResolve}
                              onDelete={props.onDeleteComment}
                            />
                          )}
                        </div>
                      );
                    })
                  ) : (
                    hunk.lines.slice(start, end).map((line, lIdx) => {
                      const cls = line.kind === "add" ? "a" : line.kind === "delete" ? "d" : "";
                      const side: "old" | "new" = line.kind === "delete" ? "old" : "new";
                      const lineNum = side === "old" ? line.old : line.new;
                      const lineComments = props.comments.filter(
                        (c) => !c.resolved && c.line === lineNum && c.side === side,
                      );
                      const isDraft = Boolean(
                        props.anchor && props.anchor.line === lineNum && props.anchor.side === side,
                      );
                      const isSel = lineComments.length > 0 || isDraft;
                      return (
                        <div key={lIdx}>
                          <div className={`dl ${cls} ${isSel ? "sel" : ""}`}>
                            <span className="ln" onClick={() => props.onStartComment(line, side)}>
                              {line.old || ""}
                            </span>
                            <span className="ln" onClick={() => props.onStartComment(line, side)}>
                              {line.new || ""}
                            </span>
                            <span className="sg">
                              {line.kind === "add" ? "+" : line.kind === "delete" ? "−" : ""}
                            </span>
                            <span className="code">
                              {renderDiffCode(line.text, line.kind, intraline.get(line))}
                            </span>
                            <button
                              type="button"
                              className="add-c"
                              aria-label="Comment"
                              onClick={() => props.onStartComment(line, side)}
                            >
                              <Icon name="plus" size={12} />
                            </button>
                          </div>
                          {(lineComments.length > 0 || isDraft) && (
                            <InlineCommentBlock
                              comments={lineComments}
                              isDraft={isDraft}
                              draft={props.draft}
                              onChangeDraft={props.onChangeDraft}
                              onCancel={props.onCancelAnchor}
                              onSave={props.onAddComment}
                              onResolve={props.onToggleResolve}
                              onDelete={props.onDeleteComment}
                            />
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function InlineCommentBlock({
  comments,
  isDraft,
  draft,
  onChangeDraft,
  onCancel,
  onSave,
  onResolve,
  onDelete,
}: {
  comments: Comment[];
  isDraft: boolean;
  draft: string;
  onChangeDraft: (v: string) => void;
  onCancel: () => void;
  onSave: () => void;
  onResolve: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="comment-thread">
      {comments.map((c) => (
        <div key={c.id} className="comment">
          <span className="avatar reviewer-avatar">Y</span>
          <div className="body">
            <div className="who">
              <b>You</b>
              <span className="fill-space" />
              <Button size="sm" variant="ghost" onClick={() => onResolve(c.id)}>
                Resolve
              </Button>
              <IconButton icon="trash" size="sm" tip="Delete comment" onClick={() => onDelete(c.id)} />
            </div>
            {c.body}
          </div>
        </div>
      ))}
      {isDraft && (
        <div className="comment-edit">
          <textarea
            autoFocus
            value={draft}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => onChangeDraft(e.target.value)}
            placeholder="Leave a comment for the agent or yourself"
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && draft.trim()) {
                e.preventDefault();
                onSave();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onCancel();
              }
            }}
          />
          <div className="row">
            <span className="faint caption-text">Markdown supported</span>
            <span className="grow" />
            <Button size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" disabled={!draft.trim()} onClick={onSave}>
              Comment <Kbd keys={["mod", "enter"]} />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
