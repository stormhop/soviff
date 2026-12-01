import { useRef, useState } from "react";
import type { Checkpoint, Thread, Turn } from "../../../entities/session/model/types";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { navigateReview } from "../../../entities/workspace/model/workspace-actions";
import { useWorkspaceStore } from "../../../entities/workspace/model/workspace-store";
import { api } from "../../../shared/api/client";
import { invalidateRepoQueries } from "../../../shared/api/query-client";
import { Button } from "../../../shared/ui/Primitives";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { WorkspaceDialog } from "../../../shared/ui/WorkspaceDialog";
import { Popover } from "../../../shared/ui/Popover";

export function openTurnChanges(thread: Thread, before: Checkpoint, after: Checkpoint, path?: string) {
  navigateReview(
    { repo: thread.worktree || thread.repo, mode: "turn", base: before.commit, head: after.commit },
    path,
    thread.worktree ? thread.repo : undefined,
  );
}

export function TurnSummary({
  thread,
  before,
  after,
  turn,
  turns,
  checkpoints,
  canUndo,
  onOpenInEditor,
}: {
  thread: Thread;
  before: Checkpoint;
  after: Checkpoint;
  turn: Turn;
  turns: Turn[];
  checkpoints: Checkpoint[];
  canUndo: boolean;
  onOpenInEditor?: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState<{
    latest: string;
    indices: number[];
    files: Map<string, { added: number; deleted: number }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const reverted = turn.status === "reverted";
  const files = after.files || [];
  const available = !!(before.commit && after.commit);
  const affected = menu ? turns.filter((t) => t.index >= turn.index && t.status !== "reverted") : [];
  const latest = affected.at(-1)?.id;
  const affectedIds = new Set(affected.map((t) => t.id));
  const affectedFiles = new Map<string, { added: number; deleted: number }>();
  for (const cp of menu ? checkpoints : []) {
    if (cp.phase !== "after" || !affectedIds.has(cp.turnId)) continue;
    for (const f of cp.files || []) {
      const total = affectedFiles.get(f.path) || { added: 0, deleted: 0 };
      affectedFiles.set(f.path, {
        added: total.added + (f.added || 0),
        deleted: total.deleted + (f.deleted || 0),
      });
      if (f.previousPath && !affectedFiles.has(f.previousPath))
        affectedFiles.set(f.previousPath, { added: 0, deleted: 0 });
    }
  }
  async function undo() {
    if (busy || !confirm) return;
    setBusy(true);
    try {
      const count = await api<number>("turn/undo", {
        threadId: thread.id,
        turnId: turn.id,
        latestTurnId: confirm.latest,
      });
      await useThreadsStore.getState().loadThread(thread.id);
      invalidateRepoQueries(thread.worktree || thread.repo);
      useWorkspaceStore.getState().setToast(`Restored ${count} file${count === 1 ? "" : "s"}`);
    } catch (e) {
      useWorkspaceStore.getState().setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }
  return (
    <div className={`turn-summary checkpoint ${reverted ? "reverted" : ""}`}>
      <span>
        Turn {turn.index} ·{" "}
        {new Date(after.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
      </span>
      {before.branch !== after.branch ? (
        <span>
          Branch {before.branch || "detached"} → {after.branch || "detached"}
        </span>
      ) : (
        before.head !== after.head && <span>HEAD → {after.head?.slice(0, 7)}</span>
      )}
      {reverted ? (
        <span>Reverted</span>
      ) : (
        <>
          {after.indexTree && (
            <>
              <span>
                {files.length} {files.length === 1 ? "file" : "files"}
              </span>
              <DiffStat
                added={files.reduce((s, f) => s + (f.added || 0), 0)}
                deleted={files.reduce((s, f) => s + (f.deleted || 0), 0)}
              />
            </>
          )}
          <Button size="sm" disabled={!available} onClick={() => openTurnChanges(thread, before, after)}>
            {available ? "Show turn changes" : "Checkpoint expired"}
          </Button>
          <button
            ref={trigger}
            className="ib sm"
            aria-label={`Turn ${turn.index} actions`}
            onClick={() => setMenu(!menu)}
          >
            ⋯
          </button>
          <Popover anchor={trigger.current} open={menu} onClose={() => setMenu(false)}>
            <button
              className="opt"
              disabled={!canUndo || !available || !before.indexTree || !affectedFiles.size}
              onClick={() => {
                setMenu(false);
                if (latest)
                  setConfirm({ latest, indices: affected.map((t) => t.index), files: affectedFiles });
              }}
            >
              Undo turn
            </button>
            {onOpenInEditor && (
              <button
                className="opt"
                onClick={() => {
                  setMenu(false);
                  onOpenInEditor();
                }}
              >
                Open in editor
              </button>
            )}
          </Popover>
          {confirm && (
            <WorkspaceDialog
              label="Undo turn"
              onDismiss={() => {
                if (!busy) setConfirm(null);
              }}
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void undo();
                }}
              >
                <div className="modal-head">
                  <h2>
                    Undo {confirm.indices.length === 1 ? "turn" : "turns"} {confirm.indices.join(", ")}?
                  </h2>
                </div>
                <div className="modal-body">
                  {Array.from(confirm.files, ([path, stats]) => (
                    <div key={path} className="session-row">
                      <span>{path}</span>
                      <DiffStat {...stats} />
                    </div>
                  ))}
                </div>
                <div className="modal-foot">
                  <button type="button" className="btn" disabled={busy} onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                  <button type="submit" className="btn primary" data-dialog-focus disabled={busy}>
                    {busy ? "Restoring…" : "Undo turn"}
                  </button>
                </div>
              </form>
            </WorkspaceDialog>
          )}
        </>
      )}
    </div>
  );
}
