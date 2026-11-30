import {
  AlignLeft,
  Columns2,
  FileCode2,
  GitBranch,
  GitCompareArrows,
  Maximize2,
  RefreshCw,
  X,
} from "lucide-react";
import { PanelResize } from "../../../shared/ui/PanelResize";
import type {
  Comment,
  Diff,
  Line,
  LineEditTarget,
  Query,
  Snapshot,
} from "../../../entities/diff/model/types";
import { DiffView } from "./DiffView";

type SplitDiffDockProps = {
  snapshot: Snapshot;
  query: Query;
  selected: string;
  diff: Diff | null;
  before: string;
  after: string;
  dockLayout: "unified" | "split";
  busy: boolean;
  scopeLoading: boolean;
  diffBusy: boolean;
  comments: Comment[];
  lineEdit: LineEditTarget | null;
  setLineEdit: (target: LineEditTarget | null) => void;
  onSetDockLayout: (layout: "unified" | "split") => void;
  onRefresh: () => void;
  onCommit: () => void;
  onExpand: () => void;
  onClose: () => void;
  onSelectFile: (path: string) => void;
  onStartComment: (line: Line, side: string) => void;
  onShowComment: (id: string) => void;
  onLineEditSaved: (message: string) => void;
};

export function SplitDiffDock({
  snapshot,
  query,
  selected,
  diff,
  before,
  after,
  dockLayout,
  busy,
  scopeLoading,
  diffBusy,
  comments,
  lineEdit,
  setLineEdit,
  onSetDockLayout,
  onRefresh,
  onCommit,
  onExpand,
  onClose,
  onSelectFile,
  onStartComment,
  onShowComment,
  onLineEditSaved,
}: SplitDiffDockProps) {
  return (
    <aside className="split-diff-dock" aria-label="Live Git diff">
      <PanelResize side="dock" />
      <div className="dock-header">
        <div className="dock-header-title">
          <GitCompareArrows size={14} />
          <strong>Diff</strong>
          <span className="dock-count">{snapshot.files.length}</span>
          {query.mode === "task" && (
            <span className="dock-scope-pill">worktree</span>
          )}
        </div>
        <div className="dock-header-actions">
          <button
            className="icon-button"
            aria-label="Refresh split diff"
            disabled={busy}
            onClick={onRefresh}
          >
            <RefreshCw size={13} className={busy ? "rotating" : ""} />
          </button>
          <button
            className="button dock-commit-btn"
            disabled={busy || diffBusy}
            onClick={onCommit}
          >
            <GitBranch size={12} />
            Commit
          </button>
          <button
            className="icon-button"
            aria-label="Expand full diff"
            onClick={onExpand}
          >
            <Maximize2 size={13} />
          </button>
          <button
            className="icon-button"
            aria-label="Close split diff"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {snapshot.files.length > 0 && (
        <div className="dock-file-strip" role="tablist" aria-label="Changed files">
          {snapshot.files.map((f) => (
            <button
              key={f.path}
              role="tab"
              aria-selected={selected === f.path}
              className={`dock-file-chip ${selected === f.path ? "active" : ""}`}
              onClick={() => onSelectFile(f.path)}
              disabled={busy}
              title={f.path}
            >
              <span className={`file-status status-${f.status}`}>{f.status}</span>
              <span>{f.path.split("/").pop()}</span>
            </button>
          ))}
        </div>
      )}

      {selected && (
        <div className="dock-file-bar">
          <span className="dock-file-path" title={selected}>
            {selected}
          </span>
          {diff && (
            <span className="diff-stats">
              <b>+{diff.added}</b>
              <em>−{diff.deleted}</em>
            </span>
          )}
          <div className="segmented dock-layout-toggle">
            <button
              aria-label="Dock unified diff"
              aria-pressed={dockLayout === "unified"}
              className={dockLayout === "unified" ? "active" : ""}
              onClick={() => onSetDockLayout("unified")}
            >
              <AlignLeft size={12} />
            </button>
            <button
              aria-label="Dock split diff"
              aria-pressed={dockLayout === "split"}
              className={dockLayout === "split" ? "active" : ""}
              onClick={() => onSetDockLayout("split")}
            >
              <Columns2 size={12} />
            </button>
          </div>
        </div>
      )}

      <div className="diff-scroll">
        {scopeLoading || diffBusy ? (
          <div className="empty dock-empty">
            <RefreshCw size={20} className="rotating" />
            <p>Reading changes…</p>
          </div>
        ) : diff ? (
          diff.binary ? (
            <div className="empty dock-empty">
              <FileCode2 size={24} />
              <h2>Binary file</h2>
              <p>Cannot preview as text diff.</p>
            </div>
          ) : !diff.lines.length ? (
            <div className="empty dock-empty">
              <FileCode2 size={24} />
              <h2>No text changes</h2>
              <p>No line-by-line patch.</p>
            </div>
          ) : (
            <DiffView
              key={`dock:${selected}`}
              diff={diff}
              layout={dockLayout}
              before={before}
              after={after}
              busy={busy}
              comments={comments}
              startComment={onStartComment}
              editContext={
                diff.canEdit && ["working", "task", "unstaged"].includes(query.mode)
                  ? {
                      repo: snapshot.repo || query.repo,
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
          <div className="empty dock-empty">
            <span className="empty-icon">
              <GitCompareArrows size={22} />
            </span>
            <h2>Working tree clean</h2>
            <p>Edits from your agent or local files will appear here live.</p>
          </div>
        )}
      </div>
    </aside>
  );
}
