import { useShallow } from "zustand/react/shallow";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { openTurnChanges } from "../../../widgets/timeline/ui/TurnSummary";
import { DiffStat } from "../../../shared/ui/DiffStat";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../shared/api/client";
import { ThreadActions } from "./ThreadActions";
import { isMac } from "../../../app/platform";
import { formatElapsed } from "../../../entities/harness/model/types";
import type { EditorTarget } from "../../../entities/harness/model/ui-prefs";
import {
  projectNameFromPath,
  type Thread,
} from "../../../entities/session/model/types";
import { HunkloMark, Icon } from "../../../shared/ui/Icon";
import { Kbd } from "../../../shared/ui/Kbd";
import { Popover } from "../../../shared/ui/Popover";
import { IconButton, StatusDot } from "../../../shared/ui/Primitives";
import { getCommandShortcutAttr } from "../../../shared/commands";

type HeaderPopover = "project" | "branch" | "openin" | "thread" | "changes" | null;

type ThreadHeaderProps = {
  sidebarOpen: boolean;
  projects: string[];
  activeRepo: string;
  branch: string;
  session: Thread | null;
  dockOpen: boolean;
  addedLines?: number;
  deletedLines?: number;
  elapsedSeconds?: number;
  defaultEditor?: EditorTarget;
  onToggleSidebar: () => void;
  onNewThread: () => void;
  onSelectProject: (repo: string) => void;
  onOpenWelcome: () => void;
  onRenameThread: (title: string) => void;
  onOpenPalette: () => void;
  onToggleDock: () => void;
  onToast: (msg: string) => void;
};

export function ThreadHeader({
  sidebarOpen,
  projects,
  activeRepo,
  branch,
  session,
  dockOpen,
  addedLines = 0,
  deletedLines = 0,
  elapsedSeconds = 0,
  defaultEditor = "goland",
  onToggleSidebar,
  onNewThread,
  onSelectProject,
  onOpenWelcome,
  onRenameThread,
  onOpenPalette,
  onToggleDock,
  onToast,
}: ThreadHeaderProps) {
  const [pop, setPop] = useState<HeaderPopover>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  const projectBtnRef = useRef<HTMLButtonElement>(null);
  const branchBtnRef = useRef<HTMLButtonElement>(null);
  const openInBtnRef = useRef<HTMLButtonElement>(null);
  const threadBtnRef = useRef<HTMLButtonElement>(null);
  const changesBtn = useRef<HTMLButtonElement>(null);
  const checkpoints = useThreadsStore(useShallow(s => (s.checkpointIdsByThread[session?.id || ""] || []).map(id => s.checkpointsById[id]).filter(cp => s.turnsById[cp.turnId]?.status !== "reverted")));
  const changedTurns = checkpoints.flatMap(after => {
    const before = checkpoints.find(cp => cp.turnId === after.turnId && cp.phase === "before");
    return after.phase === "after" && after.files?.length && after.commit && before?.commit ? [{before,after}] : [];
  });
  const titleInputRef = useRef<HTMLInputElement>(null);

  const repoName = activeRepo ? projectNameFromPath(activeRepo) : "";
  const displayTitle = session?.title || "New thread";
  const worktreeBranch = session?.branch || "";
  const isRunning =
    session?.status === "running" ||
    session?.status === "starting" ||
    session?.status === "waiting_approval";
  const isWaitingApproval = session?.status === "waiting_approval";
  const isPaused = session?.status === "paused";

  useEffect(() => {
    if (editingTitle) {
      requestAnimationFrame(() => {
        titleInputRef.current?.focus();
        titleInputRef.current?.select();
      });
    }
  }, [editingTitle]);

  function startRename() {
    setTitleDraft(displayTitle);
    setEditingTitle(true);
  }

  function commitRename() {
    const trimmed = titleDraft.trim();
    setEditingTitle(false);
    if (trimmed && trimmed !== displayTitle) {
      onRenameThread(trimmed);
    }
  }

  function togglePop(next: Exclude<HeaderPopover, null>) {
    setPop((cur) => (cur === next ? null : next));
  }

  function openExternal(target: string, label: string) {
    const repoTarget = session?.worktree || activeRepo;
    if (!repoTarget) return;
    api("system/open-in", { repo: repoTarget, text: target })
      .then(() => onToast(`Opened in ${label}`))
      .catch((e) => onToast(e instanceof Error ? e.message : String(e)));
  }

  return (
    <>
      {!sidebarOpen && (
        <>
          {!isMac && (
            <button
              type="button"
              className="crumb nd"
              onClick={onOpenPalette}
              aria-label="Application menu"
            >
              <HunkloMark size={20} />
              <Icon name="chevDown" size={12} className="faint" />
            </button>
          )}
          <IconButton
            icon="panelLeft"
            tip="Show sidebar"
            shortcut={getCommandShortcutAttr("toggle-sidebar")}
            onClick={onToggleSidebar}
          />
          <IconButton
            icon="compose"
            tip="New thread"
            shortcut={getCommandShortcutAttr("new-thread")}
            onClick={onNewThread}
          />
        </>
      )}

      <div className="crumbs">
        {repoName && (
          <>
            <button
              ref={projectBtnRef}
              type="button"
              className="crumb nd hide-680"
              onClick={() => togglePop("project")}
            >
              <Icon name="folder" size={14} />
              <span className="lbl">{repoName}</span>
              <Icon name="chevDown" size={12} className="faint" />
            </button>
            <span className="crumb-sep hide-680">/</span>
          </>
        )}

        {editingTitle ? (
          <input
            ref={titleInputRef}
            className="title-input nd"
            value={titleDraft}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-label="Thread title"
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitRename();
              if (e.key === "Escape") setEditingTitle(false);
            }}
          />
        ) : (
          <button
            type="button"
            className="crumb title nd"
            data-tip="Rename"
            onClick={startRename}
          >
            <span>{displayTitle}</span>
          </button>
        )}

        {(worktreeBranch || branch) && (
          <button
            ref={branchBtnRef}
            type="button"
            className={[`chip nd hide-900 ${worktreeBranch ? "violet" : ""}`, "branch-offset"].filter(Boolean).join(" ")}
            onClick={() => togglePop("branch")}
          >
            <Icon name={worktreeBranch ? "layers" : "branch"} size={12} />
            {worktreeBranch || branch}
          </button>
        )}
      </div>

      {session && <button type="button" ref={threadBtnRef} className="ib sm nd" aria-label="Thread actions" onClick={() => togglePop("thread")}><Icon name="more" size={14} /></button>}
      <div className="tb-spacer" />

      {isWaitingApproval && <button type="button" className="run-pill amber nd" onClick={() => {
        const card = document.querySelector<HTMLElement>(".card.approval");
        card?.scrollIntoView({ block: "center" });
        card?.focus({ preventScroll: true });
      }}><StatusDot status="approval" />Needs approval</button>}
      {isRunning && !isWaitingApproval && (
        <div className="run-pill nd">
          <StatusDot status="running" />
          <span>{formatElapsed(elapsedSeconds)}</span>
        </div>
      )}
      {isPaused && (
        <div className="run-pill nd">
          <StatusDot status="approval" />
          <span>Paused</span>
        </div>
      )}

      <button
        ref={openInBtnRef}
        type="button"
        className="ib nd hide-520"
        data-tip="Open in editor"
        data-k="mod,shift,O"
        aria-label="Open in editor"
        onClick={() => togglePop("openin")}
      >
        <Icon name="code" size={16} />
      </button>

      {(addedLines > 0 || deletedLines > 0) && <button ref={changesBtn} className="diff-toggle nd" aria-label="Review thread changes" disabled={!changedTurns.length} onClick={() => {
        if (changedTurns.length === 1 && session) openTurnChanges(session,changedTurns[0].before,changedTurns[0].after);
        else togglePop("changes");
      }}><DiffStat added={addedLines} deleted={deletedLines} label="Thread changes" /></button>}
      <button
        type="button"
        className={`diff-toggle nd ${dockOpen ? "on" : ""}`}
        data-tip={dockOpen ? "Hide session panel" : "Show session panel"}
        data-k={getCommandShortcutAttr("toggle-dock")}
        aria-label="Toggle session panel"
        onClick={onToggleDock}
      >
        <Icon name="panelRight" size={16} />
      </button>

      <Popover anchor={changesBtn.current} open={pop === "changes"} onClose={() => setPop(null)} align="right">
        {changedTurns.map(({before,after}) => <button key={after.id} className="opt" onClick={() => {setPop(null);if (session) openTurnChanges(session,before,after);}}>
          Turn {useThreadsStore.getState().turnsById[after.turnId]?.index} · {after.files?.length} files
        </button>)}
      </Popover>
      {pop === "thread" && session && (
        <ThreadActions thread={session} anchor={threadBtnRef.current} onClose={() => setPop(null)} />
      )}
      <Popover
        anchor={projectBtnRef.current}
        open={pop === "project"}
        onClose={() => setPop(null)}
      >
        <div className="pop-title">Projects</div>
        {projects.map((p) => (
          <button
            key={p}
            type="button"
            className={[`opt ${p === activeRepo ? "on" : ""}`, "menu-project"].filter(Boolean).join(" ")}
            onClick={() => {
              setPop(null);
              onSelectProject(p);
            }}
          >
            <Icon name="folder" size={14} />
            <span className="grow">
              {projectNameFromPath(p)}
              <span className="sub mono">{p}</span>
            </span>
            {p === activeRepo && <Icon name="check" size={14} className="tick" />}
          </button>
        ))}
        <div className="pop-sep" />
        <button
          type="button"
          className="opt"
          onClick={() => {
            setPop(null);
            onOpenWelcome();
          }}
        >
          <Icon name="plus" size={14} />
          <span className="grow">Open project…</span>
          <Kbd keys={["mod", "O"]} />
        </button>
      </Popover>

      <Popover
        anchor={branchBtnRef.current}
        open={pop === "branch"}
        onClose={() => setPop(null)}
      >
        <div className="pop-title">
          {worktreeBranch ? "Worktree" : "Branch"} ·{" "}
          <span className="mono">{worktreeBranch || branch}</span>
        </div>
        <button
          type="button"
          className="opt"
          onClick={() => {
            setPop(null);
            openExternal("finder", isMac ? "Finder" : "file manager");
          }}
        >
          <Icon name="folder" size={14} />
          <span className="grow">Reveal in {isMac ? "Finder" : "file manager"}</span>
        </button>
        <button
          type="button"
          className="opt"
          onClick={() => {
            setPop(null);
            openExternal("terminal", "Terminal");
          }}
        >
          <Icon name="terminal" size={14} />
          <span className="grow">Open terminal here</span>
        </button>
      </Popover>

      <Popover
        anchor={openInBtnRef.current}
        open={pop === "openin"}
        align="right"
        onClose={() => setPop(null)}
      >
        {(
          [
            ["goland", "GoLand"],
            ["vscode", "VS Code"],
            ["zed", "Zed"],
            ["cursor", "Cursor"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className="opt menu-compact"
            onClick={() => {
              setPop(null);
              openExternal(id, label);
            }}
          >
            <Icon name="code" size={14} />
            <span className="grow">{label}</span>
            {id === defaultEditor && <span className="right">default</span>}
          </button>
        ))}
        <div className="pop-sep" />
        <button
          type="button"
          className="opt"
          onClick={() => {
            setPop(null);
            openExternal("terminal", "Terminal");
          }}
        >
          <Icon name="terminal" size={14} />
          <span className="grow">Terminal</span>
        </button>
        <button
          type="button"
          className="opt"
          onClick={() => {
            setPop(null);
            openExternal("finder", isMac ? "Finder" : "File manager");
          }}
        >
          <Icon name="folder" size={14} />
          <span className="grow">{isMac ? "Finder" : "File manager"}</span>
        </button>
      </Popover>
    </>
  );
}
