import { MoreHorizontal } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "../../../shared/ui/dropdown-menu";
import {useThreadsStore} from "../../../entities/session/model/threads-store";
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
import { formatActivityDuration } from "./lib/activity-summary";

export function openTurnChanges(thread: Thread, turnId: string, path?: string) {
  const ws = thread.workspaceId;
  const layout = ws && currentLayout(ws);
  const turn=useThreadsStore.getState().turnsById[turnId];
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
  onFork,
  onRewind,
}: {
  thread: Thread | null;
  turn: Turn;
  after?: Checkpoint;
  onFork?: () => void;
  onRewind?: () => void;
}) {
  const files = after?.files || [];
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-chat-foreground-faint">
      <span>Turn {turn.index}</span>
      <span aria-hidden>·</span><span>{formatActivityDuration(turn.startedAt, turn.endedAt)}</span>
      {files.length > 0 && (
        <>
          <span aria-hidden>·</span><span>
            {files.length} {files.length === 1 ? "file" : "files"}
          </span>
          <DiffStat
            added={files.reduce((n, f) => n + (f.added || 0), 0)}
            deleted={files.reduce((n, f) => n + (f.deleted || 0), 0)}
          />
          {thread?.workspaceId && (
            <button type="button" className="rounded px-1 hover:bg-accent hover:text-foreground" onClick={() => openTurnChanges(thread, turn.id)}>
              Review changes
            </button>
          )}
        </>
      )}
      {(onFork || onRewind) && <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" aria-label={`Actions for turn ${turn.index}`} className="rounded p-0.5 hover:bg-accent"><MoreHorizontal className="size-3.5" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {onRewind && <DropdownMenuItem onSelect={onRewind}>Rewind to here</DropdownMenuItem>}
          {onFork && <DropdownMenuItem onSelect={onFork}>Fork from this response</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>
  );
}
