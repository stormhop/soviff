import type { RefObject } from "react";
import {
  AlignLeft,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCheck,
  ChevronDown,
  Circle,
  Columns2,
  Copy,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  SquareTerminal,
  X,
} from "lucide-react";
import { PanelResize } from "../../../shared/ui/PanelResize";
import { shortRef } from "../../../features/revision-picker/ui/ComparisonDialog";
import { DiffView } from "../../../widgets/diff-viewer/ui/DiffView";
import { ReviewPanel } from "../../../widgets/review-panel/ui/ReviewPanel";
import {
  comparisons,
  type Comment,
  type CommentAnchor,
  type Diff,
  type FileEntry,
  type Line,
  type LineEditTarget,
  type Notes,
  type Query,
  type Snapshot,
} from "../../../entities/diff/model/types";

type ChangesWorkspaceProps = {
  hidden: boolean;
  snapshot: Snapshot | null;
  query: Query;
  taskSourceRepo: string;
  files: FileEntry[];
  fileIndex: number;
  selected: string;
  status?: string;
  diff: Diff | null;
  before: string;
  after: string;
  filter: string;
  fileSearchRef: RefObject<HTMLInputElement | null>;
  layout: string;
  panel: boolean;
  busy: boolean;
  scopeLoading: boolean;
  diffBusy: boolean;
  error: string;
  notes: Notes;
  comments: Comment[];
  activeComments: Comment[];
  viewedCount: number;
  selectedViewed: boolean;
  stale: boolean;
  hasReviewContext: boolean;
  anchor: CommentAnchor | null;
  draft: string;
  saved: string;
  lineEdit: LineEditTarget | null;
  setLineEdit: (target: LineEditTarget | null) => void;
  isViewed: (path: string) => boolean;
  onBackToRepo: () => void;
  onChangeMode: (mode: string) => void;
  onOpenRevisions: () => void;
  onChangeBaseBranch: (base: string) => void;
  onChangeFilter: (value: string) => void;
  onSelectFile: (path: string) => void;
  onRefresh: () => void;
  onDismissError: () => void;
  onAskAgent: () => void;
  onOpenGitWorkflow: () => void;
  onCopyFeedback: () => void;
  onSetLayout: (layout: string) => void;
  onToggleReviewPanel: () => void;
  onMarkViewed: () => void;
  onStartComment: (line: Line, side: string) => void;
  onShowComment: (id: string) => void;
  onLineEditSaved: (message: string) => void;
  onReturnToAgent: () => void;
  onOpenRepo: () => void;
  onChangeSummary: (summary: string) => void;
  onChangeDraft: (draft: string) => void;
  onCancelAnchor: () => void;
  onAddComment: () => void;
  onToggleResolve: (id: string) => void;
  onDeleteComment: (id: string) => void;
  onRetrySave: () => void;
  onExportMarkdown: () => void;
};

export function ChangesWorkspace({
  hidden,
  snapshot,
  query,
  taskSourceRepo,
  files,
  fileIndex,
  selected,
  status,
  diff,
  before,
  after,
  filter,
  fileSearchRef,
  layout,
  panel,
  busy,
  scopeLoading,
  diffBusy,
  error,
  notes,
  comments,
  activeComments,
  viewedCount,
  selectedViewed,
  stale,
  hasReviewContext,
  anchor,
  draft,
  saved,
  lineEdit,
  setLineEdit,
  isViewed,
  onBackToRepo,
  onChangeMode,
  onOpenRevisions,
  onChangeBaseBranch,
  onChangeFilter,
  onSelectFile,
  onRefresh,
  onDismissError,
  onAskAgent,
  onOpenGitWorkflow,
  onCopyFeedback,
  onSetLayout,
  onToggleReviewPanel,
  onMarkViewed,
  onStartComment,
  onShowComment,
  onLineEditSaved,
  onReturnToAgent,
  onOpenRepo,
  onChangeSummary,
  onChangeDraft,
  onCancelAnchor,
  onAddComment,
  onToggleResolve,
  onDeleteComment,
  onRetrySave,
  onExportMarkdown,
}: ChangesWorkspaceProps) {
  return (
    <div className="workspace" hidden={hidden}>
      <aside className="sidebar">
        <PanelResize side="left" />
        <div className="sidebar-header">
          <h2 className="pane-title">
            Changes <span>{files.length}</span>
          </h2>
        </div>
        <div className="sidebar-top">
          {taskSourceRepo && (
            <button
              className="task-source-return"
              disabled={busy}
              onClick={onBackToRepo}
            >
              <ArrowLeft size={13} />
              Back to repository
            </button>
          )}
          <div className="section-title">Comparison</div>
          {query.mode === "task" ? (
            <div className="task-comparison-label">
              <GitBranch size={14} /> Task changes from {shortRef(query.base)}
            </div>
          ) : (
            <select
              aria-label="Comparison"
              value={query.mode}
              disabled={busy || !snapshot}
              onChange={(e) => onChangeMode(e.target.value)}
            >
              {Object.entries(comparisons)
                .filter(([mode]) => mode !== "task")
                .map(([mode, label]) => (
                  <option key={mode} value={mode}>
                    {label}
                  </option>
                ))}
            </select>
          )}
          {query.mode === "commit" && (
            <button
              className="revision-picker"
              aria-label="Choose Git revisions"
              disabled={busy}
              onClick={onOpenRevisions}
            >
              <GitCommitHorizontal size={15} />
              <span>
                {query.base ? `${shortRef(query.base)} → ` : ""}
                {shortRef(query.head || "")}
              </span>
              <ChevronDown size={13} />
            </button>
          )}
          {query.mode === "branch" && (
            <label className="base-label">
              Base branch
              <select
                aria-label="Base branch"
                value={query.base}
                disabled={busy}
                onChange={(e) => onChangeBaseBranch(e.target.value)}
              >
                {snapshot?.branches.map((b) => (
                  <option key={b}>{b}</option>
                ))}
                {!snapshot?.branches.includes(query.base) && (
                  <option>{query.base}</option>
                )}
              </select>
            </label>
          )}
          <div className="section-title files-label">
            Changed files<span>{files.length}</span>
          </div>
          <div className="filter">
            <Search size={14} />
            <input
              ref={fileSearchRef}
              aria-label="Filter files"
              placeholder="Filter files…"
              value={filter}
              onChange={(e) => onChangeFilter(e.target.value)}
            />
            <kbd>/</kbd>
          </div>
        </div>

        <div className="file-list">
          {files.map((f) => (
            <button
              key={f.path}
              className={`file-item ${selected === f.path ? "selected" : ""}`}
              onClick={() => onSelectFile(f.path)}
              disabled={busy}
            >
              <span className={`file-status status-${f.status}`}>
                {f.status}
              </span>
              <span className="file-name">
                <span>{f.path.split("/").pop()}</span>
                <small>
                  {f.previousPath
                    ? `← ${f.previousPath}`
                    : f.path.includes("/")
                      ? f.path.slice(0, f.path.lastIndexOf("/"))
                      : "repository root"}
                </small>
              </span>
              {isViewed(f.path) ? (
                <Check size={14} className="viewed-icon" />
              ) : (
                <FileCode2 size={14} className="muted" />
              )}
              {notes.comments.some((c) => c.path === f.path && !c.resolved) && (
                <span className="comment-dot" />
              )}
            </button>
          ))}
          {!files.length && (
            <div className="sidebar-empty">
              {filter
                ? "No matching files"
                : snapshot
                  ? "No changes in this comparison"
                  : "Your changed files will appear here."}
            </div>
          )}
        </div>

        <div className="sidebar-bottom">
          <div>
            <span>Review progress</span>
            <strong>
              {viewedCount} / {snapshot?.files.length || 0}
            </strong>
          </div>
          <div className="progress-track">
            <i
              style={{
                width: `${snapshot?.files.length ? (viewedCount / snapshot.files.length) * 100 : 0}%`,
              }}
            />
          </div>
          <button
            className="refresh-button"
            aria-label="Refresh changes"
            disabled={busy || !snapshot}
            onClick={onRefresh}
          >
            <RefreshCw size={13} className={busy ? "rotating" : ""} />
            {busy ? "Refreshing…" : "Refresh changes"}
            <kbd>⌘ R</kbd>
          </button>
        </div>
      </aside>

      <main className="diff-main">
        {error && (
          <div role="alert" className="error-banner">
            <span>{error}</span>
            <button
              className="icon-button"
              aria-label="Dismiss error"
              onClick={onDismissError}
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div className="diff-toolbar">
          <div className="breadcrumb">
            <GitCompareArrows size={16} />
            <span>{comparisons[query.mode] || "Changes"}</span>
          </div>
          <div className="view-controls">
            <button
              className="button ask-agent"
              aria-label="Ask agent"
              disabled={!hasReviewContext || busy || diffBusy}
              onClick={onAskAgent}
            >
              <SquareTerminal size={14} />
              <span>Ask agent</span>
            </button>
            <button
              className="button primary git-workflow-trigger"
              data-testid="open-git-workflow"
              disabled={!snapshot || busy || diffBusy}
              onClick={onOpenGitWorkflow}
            >
              <GitBranch size={14} />
              Commit &amp; push
            </button>
            {!panel && (
              <button
                className="icon-button"
                aria-label="Copy feedback"
                onClick={onCopyFeedback}
                disabled={!snapshot}
              >
                <Copy size={14} />
              </button>
            )}
            <div className="segmented">
              <button
                aria-label="Split diff"
                aria-pressed={layout === "split"}
                className={layout === "split" ? "active" : ""}
                onClick={() => onSetLayout("split")}
              >
                <Columns2 size={14} />
              </button>
              <button
                aria-label="Unified diff"
                aria-pressed={layout === "unified"}
                className={layout === "unified" ? "active" : ""}
                onClick={() => onSetLayout("unified")}
              >
                <AlignLeft size={14} />
              </button>
            </div>
            <button
              className="icon-button"
              aria-label="Toggle review panel"
              aria-expanded={panel}
              onClick={onToggleReviewPanel}
            >
              {panel ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
            </button>
          </div>
        </div>

        {selected && (
          <div className="file-heading">
            <div>
              <span className={`file-status status-${status}`}>{status}</span>
              <strong>{selected}</strong>
              {diff && (
                <span className="diff-stats">
                  <b>+{diff.added}</b>
                  <em>−{diff.deleted}</em>
                </span>
              )}
            </div>
            <button
              className={`viewed-button ${selectedViewed ? "is-viewed" : ""}`}
              disabled={!diff || busy}
              onClick={onMarkViewed}
            >
              {selectedViewed ? <CheckCheck size={14} /> : <Circle size={14} />}{" "}
              {selectedViewed
                ? "Viewed"
                : stale
                  ? "Changed · review again"
                  : "Mark viewed"}
            </button>
          </div>
        )}

        {!!diff?.metadata?.length && (
          <div className="patch-metadata">
            {diff.metadata.map((line) => (
              <code key={line}>{line}</code>
            ))}
          </div>
        )}

        <div className="diff-scroll">
          {scopeLoading || diffBusy || (busy && !snapshot) ? (
            <div className="empty">
              <RefreshCw size={25} className="rotating" />
              <h2>Reading changes</h2>
            </div>
          ) : diff ? (
            diff.binary ? (
              <div className="empty">
                <FileCode2 size={32} />
                <h2>Binary file</h2>
                <p>This file cannot be displayed as a text diff.</p>
              </div>
            ) : !diff.lines.length ? (
              <div className="empty">
                <FileCode2 size={32} />
                <h2>No text changes</h2>
                <p>This change has no line-by-line patch.</p>
              </div>
            ) : (
              <DiffView
                key={selected}
                diff={diff}
                layout={layout}
                before={before}
                after={after}
                busy={busy}
                comments={comments}
                startComment={onStartComment}
                editContext={
                  diff.canEdit && ["working", "task", "unstaged"].includes(query.mode)
                    ? {
                        repo: snapshot?.repo || query.repo,
                        mode: query.mode,
                        base: query.base,
                        head: query.head,
                        path: selected,
                        onSaved: onLineEditSaved,
                      }
                    : undefined
                }
                editTarget={lineEdit}
                setEditTarget={setLineEdit}
                showComment={onShowComment}
              />
            )
          ) : (
            <div className="empty">
              <span className="empty-icon">
                <GitCompareArrows size={32} />
              </span>
              <h2>
                {error && selected
                  ? "Diff unavailable"
                  : snapshot
                    ? "No changes to review"
                    : "Open a repository"}
              </h2>
              <p>
                {snapshot
                  ? `${before} → ${after}`
                  : "Choose a Git folder to start a review."}
              </p>
              {snapshot && query.mode === "task" && !selected ? (
                <button className="button" onClick={onReturnToAgent}>
                  Return to conversation
                </button>
              ) : snapshot ? (
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    selected ? onSelectFile(selected) : onOpenRevisions()
                  }
                >
                  {selected ? "Reload diff" : "Browse commits"}
                </button>
              ) : (
                <button className="button primary" onClick={onOpenRepo}>
                  <FolderOpen size={15} />
                  Open repository
                </button>
              )}
            </div>
          )}
        </div>

        <div className="diff-footer">
          <span>
            <span className="key-hint">+</span>Click a line number to leave a
            comment
          </span>
          <div className="file-nav">
            <button
              className="icon-button"
              aria-label="Previous file"
              disabled={busy || fileIndex <= 0}
              onClick={() => onSelectFile(files[fileIndex - 1].path)}
            >
              <ArrowLeft size={13} />
            </button>
            <span>
              {fileIndex >= 0
                ? `File ${fileIndex + 1} of ${files.length}`
                : `${files.length} files`}
            </span>
            <button
              className="icon-button"
              aria-label="Next file"
              disabled={busy || !files.length || fileIndex + 1 >= files.length}
              onClick={() => onSelectFile(files[fileIndex + 1].path)}
            >
              <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </main>

      {panel && (
        <ReviewPanel
          snapshot={snapshot}
          diff={diff}
          selected={selected}
          notes={notes}
          comments={comments}
          activeComments={activeComments}
          anchor={anchor}
          draft={draft}
          busy={busy}
          saved={saved}
          onChangeSummary={onChangeSummary}
          onChangeDraft={onChangeDraft}
          onCancelAnchor={onCancelAnchor}
          onAddComment={onAddComment}
          onToggleResolve={onToggleResolve}
          onDeleteComment={onDeleteComment}
          onSelectFile={onSelectFile}
          onRetrySave={onRetrySave}
          onCopyFeedback={onCopyFeedback}
          onExportMarkdown={onExportMarkdown}
        />
      )}
    </div>
  );
}
