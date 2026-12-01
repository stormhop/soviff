import { DiffStat } from "../../../shared/ui/DiffStat";
import { ThreadActions, ArchivedThreads } from "../../../features/thread-header/ui/ThreadActions";
import { useState } from "react";
import { isMac } from "../../../app/platform";
import {
  formatRelativeTime,
  mapSessionStatus,
  projectNameFromPath,
  type Thread,
} from "../../../entities/session/model/types";
import { HunkloMark, Icon } from "../../../shared/ui/Icon";
import { Kbd } from "../../../shared/ui/Kbd";
import { IconButton, StatusDot } from "../../../shared/ui/Primitives";
import type { ShellColumn } from "../../../shared/ui/AppShell";
import { getCommandShortcut, getCommandShortcutAttr } from "../../../shared/commands";

import type { SettingsTab } from "../../../pages/settings/ui/SettingsScreen";

export type SidebarProps = {
  width: number;
  onResize: (width: number) => void;
  activeScreen: "agent" | "changes" | "providers" | "welcome";
  projects: string[];
  activeRepo: string;
  sessionsByRepo: Record<string, Thread[]>;
  activeSessionId: string;
  reviewCount: number;
  initializing?: boolean;
  light: boolean;
  onToggleSidebar: () => void;
  onNewThread: (repo?: string) => void;
  onOpenPalette: () => void;
  onOpenReview: () => void;
  onSelectThread: (repo: string, sessionId: string) => void;
  onOpenWelcome: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  onToggleTheme: () => void;
};

export function buildSidebarColumn(props: SidebarProps): ShellColumn {
  return {
    id: "sidebar",
    kind: "side",
    width: props.width,
    minWidth: 210,
    maxWidth: 380,
    onResize: props.onResize,
    toolbar: (
      <>
        {isMac ? (
          <>
            <IconButton
              icon="panelLeft"
              tip="Hide sidebar"
              shortcut={getCommandShortcutAttr("toggle-sidebar")}
              onClick={props.onToggleSidebar}
            />
            <div className="tb-spacer" />
          </>
        ) : (
          <>
            <button
              type="button"
              className="crumb nd"
              onClick={props.onOpenPalette}
              aria-label="Application menu"
            >
              <HunkloMark size={20} />
              <b className="app-wordmark">Hunklo</b>
              <Icon name="chevDown" size={12} className="faint" />
            </button>
            <div className="tb-spacer" />
            <IconButton
              icon="panelLeft"
              tip="Hide sidebar"
              shortcut={getCommandShortcutAttr("toggle-sidebar")}
              onClick={props.onToggleSidebar}
            />
          </>
        )}
      </>
    ),
    body: <SidebarBody {...props} />,
  };
}

function SidebarBody({
  activeScreen,
  projects,
  activeRepo,
  sessionsByRepo,
  activeSessionId,
  reviewCount,
  initializing = false,
  light,
  onNewThread,
  onOpenPalette,
  onOpenReview,
  onSelectThread,
  onOpenWelcome,
  onOpenSettings,
  onToggleTheme,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const [menu, setMenu] = useState<{ thread: Thread; anchor: HTMLElement; point?: { x: number; y: number } } | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);

  const waiting = Object.entries(sessionsByRepo).flatMap(([repo, threads]) => threads.filter((t) => t.status === "waiting_approval").map((t) => ({repo, thread: t})));


  return (
    <>
      <div className="side-top">
        <button type="button" className="nav-item" aria-label="New thread" onClick={() => onNewThread()}>
          <Icon name="compose" size={16} />
          <span className="grow">New thread</span>
          <Kbd keys={getCommandShortcut("new-thread") || ["mod", "N"]} />
        </button>
        <button type="button" className="nav-item" onClick={onOpenPalette}>
          <Icon name="search" size={16} />
          <span className="grow">Search</span>
          <Kbd keys={getCommandShortcut("command-palette") || ["mod", "K"]} />
        </button>
        <button
          type="button"
          className={`nav-item ${activeScreen === "changes" ? "on" : ""}`}
          aria-label={`Review changes in working tree (${reviewCount})`}
          onClick={onOpenReview}
        >
          <Icon name="diff" size={16} />
          <span className="grow">Review working tree</span>
          <span className="count">{reviewCount}</span>
        </button>
        {waiting.length > 0 && <button className="nav-item" onClick={() => {
          const next = waiting.find((x) => x.thread.id !== activeSessionId) || waiting[0];
          onSelectThread(next.repo, next.thread.id);
          requestAnimationFrame(() => document.querySelector<HTMLElement>(".card.approval")?.focus());
        }}><Icon name="inbox" size={16} /><span className="grow">Needs you</span><span className="count amber">{waiting.length}</span></button>}
      </div>

      <div className="side-list scroll">
        {initializing && projects.length === 0 ? (
          <div className="skel-stack loading-section" role="status" aria-label="Loading projects">
            <span className="skel skel-project-heading" />
            {[160, 132, 178, 118].map((w, i) => (
              <div key={i} className="skel-row skel-project-row">
                <span className="skel skel-status-dot" />
                <div className="skel-stack skel-project-stack">
                  <span className="skel skel-line-height" style={{ width: w }} />
                  <span className="skel skel-meta-height" style={{ width: Math.round(w * 0.55) }} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          projects.map((repoPath) => {
            const isCollapsed = Boolean(collapsed[repoPath]);
            const hasLoadedSessions = Object.prototype.hasOwnProperty.call(
              sessionsByRepo,
              repoPath,
            );
            const threads = sessionsByRepo[repoPath] || [];
            const name = projectNameFromPath(repoPath);
            return (
              <div key={repoPath} className={`proj ${isCollapsed ? "collapsed" : ""}`}>
                <div
                  className="proj-head"
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setCollapsed((prev) => ({ ...prev, [repoPath]: !prev[repoPath] }))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setCollapsed((prev) => ({ ...prev, [repoPath]: !prev[repoPath] }));
                    }
                  }}
                >
                  <Icon name="chevDown" size={12} className="chev" />
                  <span className="grow truncate-label">
                    {name}
                  </span>
                  <button
                    type="button"
                    className="ib sm"
                    data-tip={`New thread in ${name}`}
                    aria-label={`New thread in ${name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onNewThread(repoPath);
                    }}
                  >
                    <Icon name="plus" size={14} />
                  </button>
                </div>

                {!isCollapsed && !hasLoadedSessions && (
                  <div className="skel-stack nested-options">
                    {[148, 124, 162].map((w, i) => (
                      <div key={i} className="skel-row skel-thread-row">
                        <span className="skel skel-status-dot" />
                        <span className="skel skel-line-height" style={{ width: w }} />
                      </div>
                    ))}
                  </div>
                )}

                {threads.map((t) => {
                  const status = mapSessionStatus(t.status);
                  const isSelected =
                    activeScreen === "agent" &&
                    repoPath === activeRepo &&
                    t.id === activeSessionId;
                  const displayTitle = t.title || "Untitled thread";
                  const showStats = Boolean(t.added || t.deleted);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`thread ${isSelected ? "on" : ""} ${t.unread && !isSelected ? "unread" : ""}`} aria-label={t.unread && !isSelected ? `Unread: ${displayTitle}` : undefined}
                      aria-haspopup="dialog"
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setMenu({ thread: t, anchor: event.currentTarget, point: { x: event.clientX, y: event.clientY } });
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                          event.preventDefault();
                          setMenu({ thread: t, anchor: event.currentTarget });
                        }
                      }}
                      onClick={() => onSelectThread(repoPath, t.id)}
                    >
                      <StatusDot status={status} />
                      <span className="t-title">{displayTitle}</span>
                      <span className="t-when">{formatRelativeTime(t.updatedAt)}</span>
                      <span className="t-meta">
                        {status === "error" ? (
                          <span className="err">Failed</span>
                        ) : t.status === "waiting_approval" ? (<span className="warn">Waiting for approval</span>) : status === "running" ? (
                          <span>Working…</span>
                        ) : showStats ? (
                          <>
                            <DiffStat added={t.added} deleted={t.deleted} label="Thread changes" />
                            {t.branch && <Icon name="layers" size={12} />}
                          </>
                        ) : (
                          <>
                            <span>{t.model || t.provider || "Draft"}</span>
                            {t.branch && <Icon name="layers" size={12} />}
                          </>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })
        )}

        <button
          type="button"
          className="nav-item section-action"
          onClick={onOpenWelcome}
        >
          <Icon name="plus" size={16} />
          <span className="grow">Add project</span>
          <Kbd keys={getCommandShortcut("open-project") || ["mod", "O"]} />
        </button>
      </div>

      {menu && <ThreadActions key={menu.thread.id} thread={menu.thread} anchor={menu.anchor} point={menu.point} onClose={() => setMenu(null)} />}
      {archiveOpen && <ArchivedThreads onClose={() => setArchiveOpen(false)} />}
      <div className="side-foot">
        <button type="button" className="nav-item" onClick={() => setArchiveOpen(true)}>
          <Icon name="archive" size={16} /><span>Archived threads</span>
        </button>
        <div className="footer-controls">
          <button
            type="button"
            className={`nav-item grow ${activeScreen === "providers" ? "on" : ""}`}
            onClick={() => onOpenSettings()}
          >
            <Icon name="settings" size={16} />
            <span className="grow">Settings</span>
            <Kbd keys={["mod", ","]} />
          </button>
          <IconButton
            icon={light ? "moon" : "sun"}
            tip={light ? "Switch to dark theme" : "Switch to light theme"}
            onClick={onToggleTheme}
          />
        </div>
      </div>
    </>
  );
}
