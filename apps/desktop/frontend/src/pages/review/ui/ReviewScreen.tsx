import { fileStatus, DiffStat } from "../../../shared/ui/DiffStat";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../shared/api/client";
import {
  invalidateRepoQueries,
  useGitStateQuery,
  useHistoryQuery,
  type GitState,
} from "../../../shared/api/query-client";
import { registerFocusHandler } from "../../../shared/commands";
import { getFileStageState, useGitIndexActions } from "../../../features/git-index";
import { useWorkspaceStore } from "../../../entities/workspace/model/workspace-store";
import type {
  Comment,
  FileEntry,
  Notes,
  Snapshot,
} from "../../../entities/diff/model/types";
import { projectNameFromPath } from "../../../entities/session/model/types";
import { compactDirPath } from "../../../shared/lib/paths";
import { Icon } from "../../../shared/ui/Icon";
import { Kbd } from "../../../shared/ui/Kbd";
import { Popover } from "../../../shared/ui/Popover";
import {
  Button,
  IconButton,
  SegmentedControl,
} from "../../../shared/ui/Primitives";
import type { ShellColumn } from "../../../shared/ui/AppShell";
import { DiffView, type DiffContentProps } from "../../../widgets/diff-viewer/ui/DiffView";

export type ReviewScreenProps = DiffContentProps & {
  active: boolean;
  snapshot: Snapshot | null;
  taskSourceRepo: string;
  files: FileEntry[];
  fileStats: Record<string, { added: number; deleted: number }>;
  selected: string;
  filter: string;
  pushAfterDefault: boolean;
  collapseViewed: boolean;
  notes: Notes;
  activeComments: Comment[];
  viewedCount: number;
  isViewed: (path: string) => boolean;
  onBack: () => void;
  onRefresh: () => void;
  onChangeMode: (mode: string) => void;
  onOpenRevisions: () => void;
  onChangeFilter: (value: string) => void;
  onSelectFile: (path: string) => void;
  onSetLayout: (layout: "unified" | "split") => void;
  onToggleWrap: () => void;
  onMarkViewed: () => void;
  onCopyFeedback: () => void;
  onAskAgent: () => void;
  onToast: (msg: string) => void;
  onGitMutation: () => void;
};

export function useReviewColumns(props: ReviewScreenProps): ShellColumn[] {
  const treeWidth = useWorkspaceStore((s) => s.treeWidth);
  const setTreeWidth = useWorkspaceStore((s) => s.setTreeWidth);
  const commitOpen = useWorkspaceStore((s) => s.commitOpen);
  const setCommitOpen = useWorkspaceStore((s) => s.setCommitOpen);
  const [fileCollapsed, setFileCollapsed] = useState<Record<string, boolean>>({});
  const [commitMsg, setCommitMsg] = useState("");
  const [pushAfter, setPushAfter] = useState(props.pushAfterDefault);
  const [amend, setAmend] = useState(false);
  const [signoff, setSignoff] = useState(false);
  const [commitBusy, setCommitBusy] = useState(false);
  const [gitError, setGitError] = useState("");
  const [scopePopOpen, setScopePopOpen] = useState(false);
  const [filePopOpen, setFilePopOpen] = useState(false);
  const [commitPopOpen, setCommitPopOpen] = useState(false);

  const scopeBtnRef = useRef<HTMLButtonElement>(null);
  const fileMoreRef = useRef<HTMLButtonElement>(null);
  const commitMoreRef = useRef<HTMLButtonElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const commitInputRef = useRef<HTMLTextAreaElement>(null);

  const repo = props.snapshot?.repo || props.query.repo;
  const mutable = ["working", "task", "staged", "unstaged"].includes(props.query.mode);
  const gitStateQuery = useGitStateQuery(repo, props.active && mutable);
  const historyQuery = useHistoryQuery(repo, props.active && mutable && commitOpen);
  const gitState = gitStateQuery.data ?? null;
  const commits = historyQuery.data?.commits || [];

  const gitIndex = useGitIndexActions(repo, {
    onToast: props.onToast,
    onError: setGitError,
  });
  const gitBusy = commitBusy || gitIndex.busy;

  useEffect(() => {
    setPushAfter(props.pushAfterDefault);
  }, [props.pushAfterDefault]);

  useEffect(() => {
    if (!props.active) return;
    return registerFocusHandler("commit", () => {
      setCommitOpen(true);
      requestAnimationFrame(() => commitInputRef.current?.focus());
    });
  }, [props.active, setCommitOpen]);

  useEffect(() => {
    const el = commitInputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(92, Math.min(220, el.scrollHeight))}px`;
  }, [commitMsg, commitOpen]);

  useEffect(() => {
    if (gitStateQuery.isError && gitStateQuery.error) {
      setGitError(
        gitStateQuery.error instanceof Error
          ? gitStateQuery.error.message
          : String(gitStateQuery.error),
      );
    }
  }, [gitStateQuery.isError, gitStateQuery.error]);

  const refreshGit = useCallback(async () => {
    if (!repo) return;
    invalidateRepoQueries(repo);
  }, [repo]);

  function fileStageState(path: string): "none" | "partial" | "full" {
    return getFileStageState(gitState, path);
  }

  async function toggleStageFile(path: string) {
    if (!gitState || !repo || gitBusy || !mutable) return;
    await gitIndex.toggleFile(path, gitState, props.query.mode === "staged" ? true : undefined);
  }

  async function stageAllFiles() {
    if (!gitState || !repo || gitBusy) return;
    await gitIndex.stageAll(gitState);
  }

  async function stageHunk(path: string, hunkIndex: number) {
    if (!gitState || !repo || gitBusy) return;
    await gitIndex.toggleHunk(path, hunkIndex, props.query.mode, gitState, props.diff?.hash);
  }

  function draftCommitMessage() {
    const staged = gitState?.staged || [];
    if (!staged.length) {
      props.onToast("Stage at least one file first");
      return;
    }
    const names = staged.slice(0, 3).map((f) => f.path.split("/").pop());
    const extra = staged.length > 3 ? ` and ${staged.length - 3} more` : "";
    setCommitMsg(`feat: update ${names.join(", ")}${extra}`);
    requestAnimationFrame(() => commitInputRef.current?.focus());
  }

  async function handleCommit() {
    if (!gitState || !repo || gitBusy || !commitMsg.trim() || !gitState.staged.length) return;
    setCommitBusy(true);
    setGitError("");
    try {
      let msg = commitMsg.trim();
      if (signoff && gitState.author && !msg.includes("Signed-off-by:")) {
        msg = `${msg}\n\nSigned-off-by: ${gitState.author}`;
      }
      await api("git/commit", {
        repo,
        message: msg,
        amend,
        expectedHead: gitState.head,
        expectedIndex: gitState.indexTree,
        expectedBranch: gitState.branch,
      });
      setCommitMsg("");
      props.onGitMutation();
      await refreshGit();
      if (pushAfter && (gitState.upstreamRemote || gitState.preferredRemote)) {
        const remote = gitState.upstreamRemote || gitState.preferredRemote;
        const fresh = await api<GitState>("git/state", { repo });
        if ((fresh.behind || 0) > 0) {
          props.onToast("Changes committed locally");
          throw new Error("The upstream branch has new commits. Integrate them before pushing.");
        }
        await api("git/push", {
          repo,
          remote,
          destination: fresh.upstreamBranch || fresh.branch,
          expectedHead: fresh.head,
          expectedIndex: fresh.indexTree,
          expectedBranch: fresh.branch,
          expectedRemoteURLs: fresh.remoteURLs?.[remote] || [],
        });
        props.onToast(`Committed and pushed to ${remote}`);
      } else {
        props.onToast("Changes committed");
      }
    } catch (e) {
      setGitError(e instanceof Error ? e.message : String(e));
    } finally {
      setCommitBusy(false);
    }
  }

  useEffect(() => {
    if (!props.active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        useWorkspaceStore.getState().toggleCommitOpen();
        return;
      }
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(target.tagName));
      if (inInput) return;

      if (e.key === "/") {
        e.preventDefault();
        filterRef.current?.focus();
      } else if (e.key === "j" && props.files.length) {
        e.preventDefault();
        const idx = props.files.findIndex((f) => f.path === props.selected);
        const next = props.files[(idx + 1) % props.files.length];
        if (next) props.onSelectFile(next.path);
      } else if (e.key === "k" && props.files.length) {
        e.preventDefault();
        const idx = props.files.findIndex((f) => f.path === props.selected);
        const prev = props.files[(idx - 1 + props.files.length) % props.files.length];
        if (prev) props.onSelectFile(prev.path);
      } else if (e.key === "v" && props.selected) {
        e.preventDefault();
        props.onMarkViewed();
      } else if (e.key === "s" && mutable && props.selected) {
        e.preventDefault();
        void toggleStageFile(props.selected);
      } else if (e.key === "Escape") {
        props.onBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.active, props.files, props.selected, gitState, gitBusy]);

  const allFiles = props.snapshot?.files || [];
  const groupedFiles = useMemo(() => {
    const map: Record<string, FileEntry[]> = {};
    for (const f of props.files) {
      const dir = f.path.split("/").slice(0, -1).join("/") || ".";
      (map[dir] ||= []).push(f);
    }
    return Object.entries(map);
  }, [props.files]);

  const currentIdx = props.files.findIndex((f) => f.path === props.selected);
  const selectedEntry = props.files[currentIdx] || props.files[0];
  const selectedLetter = fileStatus(selectedEntry?.status || "M");
  const totalChanges = (props.diff?.added || 0) + (props.diff?.deleted || 0);
  const bars = Math.min(5, Math.ceil((totalChanges / 60) * 5)) || 1;
  const addedBars = Math.round(((props.diff?.added || 0) / Math.max(1, totalChanges)) * bars);

  const scopeLabels: Record<string, string> = {
    task: "Thread worktree",
    working: "Working tree",
    staged: "Staged only",
    unstaged: "Unstaged only",
    branch: `Branch vs ${props.query.base || "main"}`,
    commit: "Revision diff",
    turn: "Turn changes",
  };

  const stagedCount = gitState?.staged.length || 0;
  const subjLen = commitMsg.split("\n")[0].length;
  const canCommitNow =
    stagedCount > 0 && commitMsg.trim().length > 0 && !gitBusy && !gitState?.conflicted;
  const repoName = repo ? projectNameFromPath(props.taskSourceRepo || repo) : "";

  const treeCol: ShellColumn = {
    id: "review-tree",
    kind: "side",
    width: treeWidth,
    minWidth: 220,
    maxWidth: 420,
    onResize: setTreeWidth,
    toolbar: (
      <>
        <IconButton icon="arrowLeft" tip="Back to thread" shortcut="esc" onClick={props.onBack} />
        <span className="toolbar-title">Review</span>
        <div className="tb-spacer" />
        <IconButton
          icon="refresh"
          tip="Refresh"
          shortcut="mod,R"
          onClick={() => {
            props.onRefresh();
            void refreshGit();
          }}
        />
      </>
    ),
    body: (
      <>
        <div className="rv-tree-head">
          <button
            ref={scopeBtnRef}
            type="button"
            className="select nd scope-select"
            onClick={() => setScopePopOpen((v) => !v)}
          >
            <span className="inline-controls">
              <Icon name={props.query.mode === "task" ? "layers" : "branch"} size={14} />
              {scopeLabels[props.query.mode] || "Working tree"}
            </span>
            <Icon name="chevDown" size={12} className="faint" />
          </button>

          <div className="rv-progress">
            <span>
              {props.viewedCount} / {allFiles.length} viewed
            </span>
            <span className="meter">
              <i
                className="accent"
                style={{
                  width: `${(props.viewedCount / Math.max(1, allFiles.length)) * 100}%`,
                }}
              />
            </span>
          </div>

          <label className="filter">
            <Icon name="search" size={14} />
            <input
              ref={filterRef}
              value={props.filter}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => props.onChangeFilter(e.target.value)}
              placeholder="Filter files"
            />
            <Kbd keys={["/"]} box />
          </label>
        </div>

        <div className="tree-sec">
          <span className="grow">Changes · {allFiles.length}</span>

        </div>

        <div className="scroll fill-space">
          {groupedFiles.length === 0 ? (
            <div className="faint tree-empty">
              {allFiles.length ? "No files match" : "Working tree is clean"}
            </div>
          ) : (
            groupedFiles.map(([dir, list]) => (
              <div key={dir}>
                <div
                  className="tnode tree-directory"
                  data-tip={dir}
                >
                  <Icon name="folder" size={14} />
                  <span className="nm">{dir === "." ? repoName : compactDirPath(dir, 34)}</span>
                </div>
                {list.map((f) => {
                  const st = fileStageState(f.path);
                  const letter = fileStatus(f.status || "M");
                  const fileCommentCount = props.activeComments.filter(
                    (c) => c.path === f.path,
                  ).length;
                  const fStats =
                    f.path === selectedEntry?.path && props.diff
                      ? { added: props.diff.added, deleted: props.diff.deleted }
                      : props.fileStats[f.path];
                  return (
                    <button
                      key={f.path}
                      type="button"
                      className={[`tnode ${props.selected === f.path ? "on" : ""} ${props.isViewed(f.path) ? "viewed" : ""}`, "tree-file"].filter(Boolean).join(" ")}
                      onClick={() => props.onSelectFile(f.path)}
                    >
                      {mutable && <span
                        className={`stg ${st}`}
                        role="checkbox"
                        aria-checked={st === "full"}
                        aria-label={st === "full" ? "Unstage file" : "Stage file"} tabIndex={0} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); void toggleStageFile(f.path); } }}
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleStageFile(f.path);
                        }}
                      >
                        {st === "full" && <Icon name="check" size={12} />}
                      </span>}
                      <span className={`status-letter ${letter}`}>{letter}</span>
                      <span className="nm">{f.path.split("/").pop()}</span>
                      {fileCommentCount > 0 && (
                        <span className="cmt">
                          <Icon name="message" size={12} />
                          {fileCommentCount}
                        </span>
                      )}
                      {fStats && (fStats.added > 0 || fStats.deleted > 0) && (
                        <DiffStat added={fStats.added} deleted={fStats.deleted} />
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div
          className="side-foot review-shortcuts"
        >
          <span>
            <Kbd keys={["j"]} /> <Kbd keys={["k"]} /> files
          </span>
          <span>
            <Kbd keys={["v"]} /> viewed
          </span>
          <span>
            <Kbd keys={["s"]} /> stage
          </span>
        </div>

        <Popover
          anchor={scopeBtnRef.current}
          open={scopePopOpen}
          onClose={() => setScopePopOpen(false)}
        >
          {(
            [
              ["working", "Working tree", "folder"],
              ["unstaged", "Unstaged only", "folder"],
              ["staged", "Staged only", "check"],
              ["branch", "Branch vs base", "branch"],
            ] as const
          ).map(([mode, label, icon]) => (
            <button
              key={mode}
              type="button"
              className={[`opt ${props.query.mode === mode ? "on" : ""}`, "menu-medium"].filter(Boolean).join(" ")}
              onClick={() => {
                setScopePopOpen(false);
                props.onChangeMode(mode);
              }}
            >
              <Icon name={icon} size={14} />
              <span className="grow">{label}</span>
              {props.query.mode === mode && <Icon name="check" size={14} className="tick" />}
            </button>
          ))}
          <div className="pop-sep" />
          <button
            type="button"
            className="opt"
            onClick={() => {
              setScopePopOpen(false);
              props.onOpenRevisions();
            }}
          >
            <Icon name="search" size={14} />
            <span className="grow">Compare revisions…</span>
          </button>
        </Popover>
      </>
    ),
  };

  const mainCol: ShellColumn = {
    id: "review-main",
    kind: "main",
    toolbar: (
      <>
        <div className="crumbs">
          {repoName && (
            <>
              <span className="crumb plain-cursor">
                <Icon name="folder" size={14} />
                <span className="lbl">{repoName}</span>
              </span>

            </>
          )}

        </div>
        <div className="tb-spacer" />
        <IconButton
          icon="chevUp"
          tip="Previous file"
          shortcut="k"
          disabled={props.files.length <= 1}
          onClick={() => {
            if (!props.files.length) return;
            const prev = props.files[(currentIdx - 1 + props.files.length) % props.files.length];
            if (prev) props.onSelectFile(prev.path);
          }}
        />
        <IconButton
          icon="chevDown"
          tip="Next file"
          shortcut="j"
          disabled={props.files.length <= 1}
          onClick={() => {
            if (!props.files.length) return;
            const next = props.files[(currentIdx + 1) % props.files.length];
            if (next) props.onSelectFile(next.path);
          }}
        />
        <SegmentedControl
          value={props.layout}
          options={[
            { value: "unified", label: "Unified" },
            { value: "split", label: "Split" },
          ]}
          onChange={props.onSetLayout}
        />
        <IconButton icon="wrap" tip="Wrap long lines" active={props.wrapLines} onClick={props.onToggleWrap} />
        {mutable && <IconButton
          icon="panelRight"
          active={commitOpen}
          tip={commitOpen ? "Hide commit panel" : "Show commit panel"}
          shortcut="mod,shift,C"
          onClick={() => setCommitOpen(!commitOpen)}
        />}

      </>
    ),
    body: (() => {
      const isSelectedCollapsed = selectedEntry
        ? selectedEntry.path in fileCollapsed
          ? fileCollapsed[selectedEntry.path]
          : props.collapseViewed && props.isViewed(selectedEntry.path)
        : false;
      return (
      <>
        {!selectedEntry ? (
          <div className="scroll fill-space">
            <div className="faint review-empty">
              Nothing to review. Working tree is clean.
            </div>
          </div>
        ) : (
          <div className={`dfile dfile-single ${isSelectedCollapsed ? "collapsed" : ""}`}>
            <div className="dfile-head">
              <button
                type="button"
                className="ib sm"
                aria-label={isSelectedCollapsed ? "Expand file" : "Collapse file"}
                onClick={() =>
                  setFileCollapsed((prev) => ({
                    ...prev,
                    [selectedEntry.path]: !isSelectedCollapsed,
                  }))
                }
              >
                <Icon name="chevDown" size={14} className="chev" />
              </button>
              <span className={`status-letter ${selectedLetter}`}>{selectedLetter}</span>
              <span className="path" data-tip={selectedEntry.path}>
                {selectedEntry.path.includes("/")
                  ? `${selectedEntry.path.slice(0, selectedEntry.path.lastIndexOf("/"))}/`
                  : ""}
                <b>{selectedEntry.path.split("/").pop()}</b>
              </span>
              {props.diff && (
                <>
                  <DiffStat added={props.diff.added} deleted={props.diff.deleted} />
                  <span className="stat-bar">
                    {[0, 1, 2, 3, 4].map((i) => (
                      <i key={i} className={i < addedBars ? "a" : i < bars ? "d" : ""} />
                    ))}
                  </span>
                </>
              )}
              <span className="grow" />
              {props.comments.filter((c) => !c.resolved).length > 0 && (
                <span className="chip accent">
                  <Icon name="message" size={12} />
                  {props.comments.filter((c) => !c.resolved).length}
                </span>
              )}

              <button
                type="button"
                className={`viewed-box ${props.isViewed(selectedEntry.path) ? "on" : ""}`}
                onClick={props.onMarkViewed}
              >
                <span className="cb">
                  {props.isViewed(selectedEntry.path) && <Icon name="check" size={12} />}
                </span>
                Viewed
              </button>
              <button
                ref={fileMoreRef}
                type="button"
                className="ib sm"
                data-tip="File actions"
                aria-label="File actions"
                onClick={() => setFilePopOpen((v) => !v)}
              >
                <Icon name="more" size={14} />
              </button>
            </div>

            <DiffView key={[selectedEntry.path, props.diff?.hash, props.layout].join("/")} {...props} repo={repo}
              selectedEntry={selectedEntry} mutable={mutable} gitBusy={gitBusy} refreshGit={refreshGit}
              stageHunk={(index) => void stageHunk(selectedEntry.path, index)}
              discardHunk={(index) => void gitIndex.discard(selectedEntry.path, props.query.mode, props.diff!.hash, index)} />
          </div>
        )}

        <Popover
          anchor={fileMoreRef.current}
          open={filePopOpen}
          align="right"
          onClose={() => setFilePopOpen(false)}
        >
          {selectedEntry && (
            <>
              <button
                type="button"
                className="opt menu-file"
                onClick={() => {
                  setFilePopOpen(false);
                  navigator.clipboard?.writeText(selectedEntry.path).catch(() => {});
                  props.onToast("Path copied");
                }}
              >
                <Icon name="copy" size={14} />
                <span className="grow">Copy path</span>
              </button>
              {mutable && <button type="button" className="opt" disabled={gitBusy || !props.diff?.hash} onClick={() => {
                setFilePopOpen(false);
                void gitIndex.discard(selectedEntry.path, props.query.mode, props.diff!.hash);
              }}><Icon name="trash" size={14} />Discard file</button>}

              <button
                type="button"
                className="opt"
                onClick={() => {
                  setFilePopOpen(false);
                  props.onMarkViewed();
                }}
              >
                <Icon name="eye" size={14} />
                <span className="grow">
                  {props.isViewed(selectedEntry.path) ? "Mark unviewed" : "Mark viewed"}
                </span>
                <Kbd keys={["v"]} />
              </button>
            </>
          )}
        </Popover>

        {props.activeComments.length > 0 && (
          <div className="feedback-bar">
            <Icon name="message" size={14} />
            <span className="grow">
              {props.activeComments.length} review comment
              {props.activeComments.length === 1 ? "" : "s"}
            </span>
            <Button size="sm" variant="ghost" onClick={props.onCopyFeedback}>
              <Icon name="copy" size={14} />
              Copy
            </Button>
            <Button size="sm" variant="primary" onClick={props.onAskAgent}>
              Send to agent
            </Button>
          </div>
        )}
      </>
      );
    })(),
  };

  const commitCol: ShellColumn = {
    id: "review-commit",
    kind: "dock",
    width: 320,
    minWidth: 280,
    maxWidth: 380,
    toolbar: ({ overlay }) => (
      <>
        <span className="pane-title">Commit</span>
        <div className="tb-spacer" />
        <span className="faint num text-small">
          {stagedCount} staged
        </span>
        {overlay && (
          <IconButton
            icon="panelRight"
            active
            tip="Hide commit panel"
            shortcut="mod,shift,C"
            onClick={() => setCommitOpen(false)}
          />
        )}
      </>
    ),
    body: (
      <div className="scroll fill-space">
        <div className="rv-sec">
          <div className="branch-card">
            <div className="branch-line">
              <Icon name={props.query.mode === "task" ? "layers" : "branch"} size={14} />
              <span className="grow mono">{gitState?.branch || props.snapshot?.branch || "HEAD"}</span>
              {gitState?.ahead !== undefined && <span className="num" aria-label="Upstream comparison">{gitState.ahead} ahead · {gitState.behind} behind</span>}
            </div>
            {Boolean(gitState?.behind) && <div className="warn">{gitState?.ahead ? "Branches have diverged. " : ""}Integrate upstream changes before pushing.</div>}
            <div className="branch-line faint text-small">
              <Icon name="branch" size={14} />
              <span className="grow">
                {gitState?.upstreamRemote
                  ? `${gitState.upstreamRemote}/${gitState.upstreamBranch}`
                  : gitState?.preferredRemote || "local only"}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={gitBusy || !gitState?.remotes.length}
                onClick={async () => {
                  if (!repo) return;
                  setCommitBusy(true);
                  try {
                    await api("git/fetch", { repo });
                    props.onToast("Fetched from remote");
                    await refreshGit();
                  } catch (e) {
                    setGitError(e instanceof Error ? e.message : String(e));
                  } finally {
                    setCommitBusy(false);
                  }
                }}
              >
                <Icon name="refresh" size={12} />
                Fetch
              </Button>
            </div>
          </div>
        </div>

        <div className="rv-sec">
          <h3>
            <span className="grow">Message</span>
            <Button size="sm" variant="ghost" onClick={draftCommitMessage}>
              <Icon name="pencil" size={12} />
              Draft from diff
            </Button>
          </h3>
          <textarea
            ref={commitInputRef}
            className="commit-msg"
            value={commitMsg}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => setCommitMsg(e.target.value)}
            placeholder={"Summary of the change\n\nOptional description"}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canCommitNow) {
                e.preventDefault();
                void handleCommit();
              }
            }}
          />
          <div className="commit-meta">
            <span>
              {stagedCount} file{stagedCount === 1 ? "" : "s"} staged
              {stagedCount === 0 && (gitState?.unstaged.length || 0) > 0 && (
                <button
                  type="button"
                  className="commit-stage-link"
                  disabled={gitBusy}
                  onClick={() => void stageAllFiles()}
                >
                  Stage all ({gitState?.unstaged.length})
                </button>
              )}
            </span>
            <span className={`${subjLen > 72 ? "warn" : ""} num`}>{subjLen}/72</span>
          </div>

          {gitError && (
            <div
              role="alert"
              className="commit-error"
            >
              <div className="commit-error-message">
                <span className="grow">{gitError}</span>
                <IconButton
                  icon="x"
                  size="sm"
                  tip="Dismiss"
                  onClick={() => setGitError("")}
                />
              </div>
              {/authentication|username|terminal prompts|permission denied/i.test(gitError) && (
                <div className="action-group">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (!repo) return;
                      api("system/open-in", { repo, text: "terminal" })
                        .then(() => props.onToast("Opened Terminal — run git fetch to sign in"))
                        .catch((e) => props.onToast(e instanceof Error ? e.message : String(e)));
                    }}
                  >
                    <Icon name="terminal" size={12} />
                    Open Terminal
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="commit-actions">
            <div className={`btn-split ${!canCommitNow ? "inactive" : ""}`}>
              <Button
                variant="primary"
                disabled={!canCommitNow}
                data-tip={
                  stagedCount === 0
                    ? "Stage at least one file to commit"
                    : !commitMsg.trim()
                      ? "Enter a commit message"
                      : undefined
                }
                onClick={() => void handleCommit()}
              >
                {gitBusy ? "Working…" : pushAfter ? "Commit & push" : "Commit"}{" "}
                <Kbd keys={["mod", "enter"]} />
              </Button>
              <button
                ref={commitMoreRef}
                type="button"
                className="btn primary"
                disabled={gitBusy}
                aria-label="More commit options"
                onClick={() => setCommitPopOpen((v) => !v)}
              >
                <Icon name="chevDown" size={14} />
              </button>
            </div>
          </div>

          <button
            type="button"
            className="check-line"
            onClick={() => setAmend((v) => !v)}
          >
            <span className={`cb-sq ${amend ? "on" : ""}`}>
              {amend && <Icon name="check" size={12} />}
            </span>
            Amend last commit
          </button>
          <button
            type="button"
            className="check-line"
            onClick={() => setSignoff((v) => !v)}
          >
            <span className={`cb-sq ${signoff ? "on" : ""}`}>
              {signoff && <Icon name="check" size={12} />}
            </span>
            Sign off
          </button>

          {gitState?.author && (
            <div className="faint commit-hint">
              Author: {gitState.author}
            </div>
          )}
        </div>

        <div className="rv-sec">
          <h3>
            <span className="grow">Review comments</span>
            <span className="count">{props.activeComments.length}</span>
          </h3>
          {props.activeComments.length === 0 ? (
            <div className="faint text-small">
              Click a line number to comment.
            </div>
          ) : (
            <>
              {props.activeComments.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="c-item file-feedback"
                  onClick={() => props.onSelectFile(c.path)}
                >
                  <span className="loc">
                    {c.path.split("/").pop()}:{c.line}
                  </span>
                  {c.body}
                </button>
              ))}
              <div className="commit-feedback-actions">
                <Button size="sm" variant="primary" onClick={props.onAskAgent}>
                  Send to agent
                </Button>
                <Button size="sm" variant="ghost" onClick={props.onCopyFeedback}>
                  Copy Markdown
                </Button>
              </div>
            </>
          )}
        </div>

        <div className="rv-sec borderless">
          <h3>History</h3>
          {commits.slice(0, 5).map((c) => (
            <div key={c.hash} className="log-row">
              <Icon name="commit" size={14} />
              <span className="grow">{c.subject}</span>
              <span className="mono faint text-xs">
                {c.shortHash}
              </span>
            </div>
          ))}
        </div>

        <Popover
          anchor={commitMoreRef.current}
          open={commitPopOpen}
          align="right"
          onClose={() => setCommitPopOpen(false)}
        >
          <button
            type="button"
            className="opt menu-compact"
            onClick={() => {
              setPushAfter(true);
              setCommitPopOpen(false);
            }}
          >
            <span className="grow">Commit &amp; push</span>
            {pushAfter && <Icon name="check" size={14} className="tick" />}
          </button>
          <button
            type="button"
            className="opt"
            onClick={() => {
              setPushAfter(false);
              setCommitPopOpen(false);
            }}
          >
            <span className="grow">Commit only</span>
            {!pushAfter && <Icon name="check" size={14} className="tick" />}
          </button>
        </Popover>
      </div>
    ),
  };

  if (!mutable) return [treeCol, {...mainCol, body: <><div className="history-banner">Viewing history <Button size="sm" onClick={() => props.onChangeMode("working")}>Working tree</Button></div>{mainCol.body}</>}];
  return commitOpen ? [treeCol, mainCol, commitCol] : [treeCol, mainCol];
}
