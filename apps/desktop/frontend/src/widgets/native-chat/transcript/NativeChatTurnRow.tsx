import { msg } from "../../../shared/i18n/use-translate";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type {
  Checkpoint,
  Thread,
  Turn,
} from "../../../entities/session/model/types";
import {
  apply,
  currentLayout,
  makeTab,
} from "../../../entities/workspace-layout/model/tabs-store";
import { DiffStat } from "../../../shared/ui/DiffStat";

export function openTurnChanges(thread: Thread, turnId: string, path?: string) {
  const ws = thread.workspaceId;
  const layout = ws && currentLayout(ws);
  const turn = useThreadsStore.getState().turnsById[turnId];
  if (!ws || !layout || !turn) return;
  apply(ws, {
    type: "open",
    tab: makeTab(
      ws,
      layout.activeGroupId,
      "diff",
      "diff:turn:" + thread.id + ":" + turn.index,
      path || "Turn changes"
    ),
  });
}

export function NativeChatTurnRow({
  thread,
  turn,
  after,
}: {
  thread: Thread | null;
  turn: Turn;
  after?: Checkpoint;
}) {
  const files = after?.files || [];
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-chat-foreground-faint">
      <span>
        {files.length} {files.length === 1 ? msg("file") : msg("files")}
      </span>
      <DiffStat
        added={files.reduce((n, f) => n + (f.added || 0), 0)}
        deleted={files.reduce((n, f) => n + (f.deleted || 0), 0)}
      />
      {thread?.workspaceId && (
        <button type="button" className="rounded px-1 hover:bg-accent hover:text-foreground" onClick={() => openTurnChanges(thread, turn.id)}>{msg("Review changes")}</button>
      )}
    </div>
  );
}
