import { portablePath } from "../../../shared/lib/local-path";
import { useState, type ReactNode } from "react";
import { ChevronRight, EyeOff, Undo2 } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import type {
  Checkpoint,
  TranscriptThread,
  Turn,
} from "../../../entities/session/model/types";
import {
  apply,
  currentLayout,
  makeTab,
} from "../../../entities/workspace-layout/model/tabs-store";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { AnimatedHeight } from "../../../shared/ui/AnimatedHeight";
import { ChangeFileIcon } from "../../right-sidebar/ChangeFileIcon";

const TURN_DIFF_FILE_LIMIT = 5;

export function openTurnChanges(thread: TranscriptThread, turnId: string, path?: string) {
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

export function nativeChatFileType(path: string) {
  const name = path.split(/[\\/]/).pop() ?? path;
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : "FILE";
}

function relativePath(path: string, root?: string) {
  path = portablePath(path);
  if (root) root = portablePath(root);
  if (root && path.startsWith(root.replace(/\/$/, "") + "/")) return path.slice(root.replace(/\/$/, "").length + 1);
  return path;
}

function TurnDiffFileRow({
  path,
  added,
  deleted,
  removed,
  root,
  onOpen,
  patch,
}: {
  path: string;
  added: number;
  deleted: number;
  removed: boolean;
  root?: string;
  onOpen?: () => void;
  patch?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const shown = relativePath(path, root);
  const name = shown.split("/").pop() || shown;
  const dir = shown.slice(0, -name.length);
  const content = (
    <>
      <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5">
        <ChangeFileIcon path={path} />
      </span>
      <span className="flex min-w-0 items-baseline truncate">
        {dir ? <span className="min-w-0 truncate">{dir}</span> : null}
        <span className="shrink-0 font-medium text-chat-foreground-strong">{name}</span>
      </span>
      <DiffStat added={added} deleted={deleted} hideZero />
      <span className="ml-auto shrink-0 whitespace-nowrap font-mono text-2xs">
        {removed ? msg("Deleted") : nativeChatFileType(path)}
      </span>
    </>
  );
  const rowClass = "flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md pl-1 pr-1.5 text-left text-detail text-[var(--tertiary-foreground)]";
  return (
    <div>
      <div className="flex min-w-0 items-center gap-0.5">
        {onOpen && !removed ? (
          <button
            type="button"
            className={`${rowClass} cursor-pointer hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
            onClick={onOpen}
          >
            <span className="sr-only">{msg("Open diff")}: </span>
            {content}
          </button>
        ) : (
          <div className={rowClass} aria-disabled>
            {content}
          </div>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          className="shrink-0"
          aria-expanded={open}
          aria-label={msg("Show diff: {{path}}", { path })}
          disabled={!patch}
          onClick={() => setOpen(!open)}
        >
          <ChevronRight aria-hidden className={open ? "size-3.5 rotate-90" : "size-3.5"} />
        </Button>
      </div>
      {patch ? (
        <AnimatedHeight open={open}>
          <div className="pb-1.5 pt-0.5">{patch}</div>
        </AnimatedHeight>
      ) : null}
    </div>
  );
}

export function NativeChatTurnRow({
  thread,
  turn,
  after,
  patches,
  onUndo,
}: {
  thread: TranscriptThread | null;
  turn: Turn;
  after?: Checkpoint;
  patches?: Record<string, ReactNode>;
  onUndo?: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const files = after?.files || [];
  const visible = showAll ? files : files.slice(0, TURN_DIFF_FILE_LIMIT);
  const remaining = files.length - visible.length;
  const hideTurnDiffs = () => {
    const store = useWorkspaceStore.getState();
    store.setTurnDiffSummaryHidden(true);
    store.addUndoToast({
      id: "hide-turn-diff",
      text: msg("Soviff won't show turn diffs anymore"),
      actionLabel: msg("Undo"),
      onAction: () => useWorkspaceStore.getState().setTurnDiffSummaryHidden(false),
    });
  };
  return (
    <div
      data-native-chat-turn-diff="true"
      className="group/chat-card overflow-hidden rounded-lg border border-border bg-card p-2 text-xs text-[var(--tertiary-foreground)]"
    >
      <div className="flex min-w-0 items-center gap-1.5 px-1 pb-1">
        <span className="min-w-0 truncate">
          {msg("{{count}} changed files", { count: files.length, defaultValue_one: "{{count}} changed file" })}
        </span>
        <DiffStat
          added={files.reduce((n, f) => n + (f.added || 0), 0)}
          deleted={files.reduce((n, f) => n + (f.deleted || 0), 0)}
          hideZero
        />
        {onUndo && (
          <Button variant="ghost" size="xs" className="-my-1 ml-auto" onClick={onUndo}>
            <Undo2 aria-hidden />
            {msg("Undo turn")}
          </Button>
        )}
        <span className={(onUndo ? "" : "ml-auto ") + "-my-1 flex shrink-0 pointer-events-none opacity-0 transition-opacity group-hover/chat-card:pointer-events-auto group-hover/chat-card:opacity-100 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100"}>
          <Hint label={msg("Hide")}>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={msg("Hide")}
              onClick={hideTurnDiffs}
            >
              <EyeOff aria-hidden className="size-3.5" />
            </Button>
          </Hint>
        </span>
      </div>
      <div className="space-y-0.5">
        {visible.map((file) => (
          <TurnDiffFileRow
            key={file.path}
            path={file.path}
            added={file.added || 0}
            deleted={file.deleted || 0}
            removed={file.status === "D" || file.status === "deleted"}
            root={thread?.worktree || thread?.repo}
            onOpen={thread?.workspaceId ? () => openTurnChanges(thread, turn.id, file.path) : undefined}
            patch={patches?.[file.path]}
          />
        ))}
        {remaining > 0 ? (
          <Button variant="ghost" size="xs" onClick={() => setShowAll(true)}>
            {msg("Show {{count}} more", { count: remaining })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
