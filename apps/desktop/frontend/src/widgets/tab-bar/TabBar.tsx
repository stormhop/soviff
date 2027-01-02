import { MovingPill } from "../../shared/ui/moving-pill";
import { msg } from "../../shared/i18n/use-translate";
import { comparisons, type FileEntry } from "../../entities/diff/model/types";
import { useQuery } from "@tanstack/react-query";
import { chatDisplayTitle } from "../../entities/provider/model/types";
import { SessionAgentIcon } from "../../shared/ui/agent-icon";
import { sidebarState } from "../sidebar/ui/SidebarStatus";
import { Input } from "../../shared/ui/input";
import { ShellHistory } from "../../shared/ui/shell-history";
import { Hint } from "../../shared/ui/Hint";
import { CombinedDiff, Editor, FileDiff } from "../tab-group/file-views";
import { fileDiffScopeLabel, parseFileDiffEntity } from "../diff/file-diff-entity";
import { diffFilesQuery } from "../diff/file-section-query";
import { dirtyTabPaths, useDirty } from "../editor/buffers";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  Terminal,
  FileCode,
  GitCompareArrows,
  GitGraph,
  LayoutList,
  MessageSquare,
  Plus,
  Ellipsis,
  X,
  Archive, Trash2, Pencil, Copy, CopyX, Pin, Columns2, Rows2,
  Check,
  ChevronLeft,
  ChevronRight,
  ArrowRightLeft,
  SquareArrowRight,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuSeparator,
  ContextMenuItem,
  ContextMenuTrigger,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "../../shared/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import type {
  Tab,
  TabGroup,
} from "../../entities/workspace-layout/model/layout";
import { useShallow } from "zustand/react/shallow";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { chatStatus } from "../../entities/session/model/chat-status";

export const tabIcons = {
  terminal: Terminal,
  "git-graph": GitGraph,
  "check-details": FileCode,
  "task-overview": LayoutList,
  editor: FileCode,
  diff: GitCompareArrows,
  "agent-session": MessageSquare,
};
const colors = { None: "", Blue: "#3b82f6", Purple: "#a855f7", Pink: "#ec4899", Red: "#ef4444", Orange: "#f97316", Yellow: "#eab308", Green: "#22c55e", Teal: "#14b8a6", Gray: "#9ca3af" };
type Props = {
  top?: boolean;
  topLeft?: boolean;
  leading?: (menu: boolean) => ReactNode;
  trailing?: ReactNode;
  group: TabGroup;
  groups: TabGroup[];
  tabs: Tab[];
  agents:{id:string;name:string}[];
  focused: boolean;
  createMenu: ReactNode;
  paneMenu?: ReactNode;
  showCreate: boolean;
  onCreate: (open: boolean) => void;
  action: (action: string, tab?: Tab, value?: string) => void;
  canSplit: boolean;
  canClosePane: boolean;
};
function defaultTabLabel(tab: Tab) {
  if (tab.contentType === "task-overview") return msg("Overview");
  if (tab.contentType === "terminal") {
    const number = /^Terminal (\d+)$/.exec(tab.label)?.[1];
    if (number) return msg("Terminal {{number}}", { number });
  }
  if (tab.contentType === "git-graph" && tab.label === "Git Graph") return msg("Git Graph");
  if (tab.contentType === "diff" && tab.entityId.startsWith("diff:") && Object.values(comparisons).includes(tab.label))
    return msg(comparisons[tab.entityId.slice(5)] ?? tab.label);
  return tab.label;
}

function FileDiffLabel({ tab, scope, path, label }: { tab: Tab; scope: string; path: string; label: string }) {
  const select = useCallback((files: FileEntry[]) => files.find((file) => file.path === path)?.status, [path]);
  const { data: status } = useQuery({
    ...diffFilesQuery(tab.worktreeId, scope),
    enabled: false,
    select,
  });
  return (
    <span className="tab-diff-label" data-status={status}>
      <span className="tab-name">
        {label}{!tab.customLabel && !tab.generatedLabel && " " + msg("(diff)")}
      </span>
      {status && <span className="tab-diff-status">{status === "?" ? msg("U") : status}</span>}
    </span>
  );
}

function tabTitle(tab: Tab, threadTitle?: string) {
  const diff = tab.contentType === "diff" && parseFileDiffEntity(tab.entityId);
  return tab.customLabel ?? (threadTitle !== undefined
    ? chatDisplayTitle(threadTitle)
    : tab.generatedLabel ?? (diff ? diff.path.slice(diff.path.lastIndexOf("/") + 1) : defaultTabLabel(tab)));
}

function TabMenuItem({ tab, active, select }: { tab: Tab; active: boolean; select: () => void }) {
  const title = useThreadsStore((s) => tab.contentType === "agent-session" ? s.threadsById[tab.entityId]?.title : undefined);
  return (
    <DropdownMenuItem onSelect={select}>
      <Check className={active ? "size-3.5" : "invisible size-3.5"} />
      <span className="truncate">{tabTitle(tab, title)}</span>
    </DropdownMenuItem>
  );
}

function TabButton({
  tab,
  active,
  action,
  canSplit,agents,groups,
}: Pick<Props, "action" | "canSplit" | "agents" | "groups"> & { tab: Tab; active: boolean }) {
  const dirty = useDirty(s => dirtyTabPaths(tab, s).length > 0);
  const drop = useDroppable({ id: "before:" + tab.id });
  const thread = useThreadsStore(useShallow((s) => {
    if (tab.contentType !== "agent-session") return;
    const chat = s.threadsById[tab.entityId];
    if (!chat) return;
    const { provider, title, unread, worktree } = chat;
    return { provider, title, status: chatStatus(chat), unread, worktree };
  }));
  const defaultProvider = useSettingsStore(s => s.settings.provider);
  const provider = thread?.provider || tab.agentSessionAgent || defaultProvider;
  const providerAgent = agents.find((agent) => agent.id === provider);
  const providerIcon = providerAgent?.name.toLowerCase().includes("antigravity") ? "antigravity" : provider;
  const Icon = tabIcons[tab.contentType];
  const diff = tab.contentType === "diff" && parseFileDiffEntity(tab.entityId);
  function prepare() {
    action("prepare", tab);
    if (active) return;
    if (tab.contentType === "editor") void Editor.preload().catch(() => undefined);
    if (tab.contentType === "diff") void (diff ? FileDiff : CombinedDiff).preload().catch(() => undefined);
  }
  const fixed = tab.contentType === "task-overview";
  const label = tabTitle(tab, thread?.title);
  const comparison = diff ? diff.path + " · " + fileDiffScopeLabel(diff.scope) : undefined;
  const unread = !!thread && !active && sidebarState(thread.status, thread.unread) === "unread";
  const dirtyMark = dirty && <span className="tab-dirty" role="img" aria-label={msg("Unsaved changes")} />;
  const leading = tab.contentType === "agent-session" ? (
    <SessionAgentIcon agent={providerIcon} status={unread ? undefined : thread?.status ?? "idle"} />
  ) : <Icon size={13} />;
  const contents = (
    <>
      {leading}
      {diff ? <FileDiffLabel tab={tab} {...diff} label={label} /> : <span className="tab-name">{label}</span>}
      {tab.color && <i className="tab-color" style={{ background: tab.color }} />}
      {unread && <span className="tab-unread" role="img" aria-label={msg("Unread")} />}
      {tab.isPinned && dirtyMark}
      {tab.isPinned && !fixed && <Pin className="tab-pin" size={11} role="img" aria-label={msg("Pinned")} />}
    </>
  );
  const drag = useDraggable({ id: tab.id, data: { group: tab.groupId, contents } });
  const [rename, setRename] = useState<string | null>(null);
  const clickedPreview = useRef(false);
  const renameInitial = useRef("");
  const renameCommitted = useRef(false);
  const renameRaf = useRef<number | null>(null);
  const setRenameInput = useCallback((el: HTMLInputElement | null) => {
    if (renameRaf.current !== null) {
      cancelAnimationFrame(renameRaf.current);
      renameRaf.current = null;
    }
    if (el) {
      renameRaf.current = requestAnimationFrame(() => {
        renameRaf.current = null;
        el.focus();
        el.select();
      });
    }
  }, []);
  useEffect(() => () => {
    if (renameRaf.current !== null) {
      cancelAnimationFrame(renameRaf.current);
      renameRaf.current = null;
    }
  }, []);
  function openRename() {
    renameCommitted.current = false;
    renameInitial.current = label;
    setRename(label);
  }
  function finishRename() {
    if (renameCommitted.current || rename === null) return;
    renameCommitted.current = true;
    if (rename !== renameInitial.current) action("rename", tab, rename);
    setRename(null);
  }
  function cancelRename() {
    renameCommitted.current = true;
    setRename(null);
  }
  function item(label: string, op: string, Glyph = X, variant?: "default" | "destructive") {
    return (
      <ContextMenuItem variant={variant} onSelect={() => op === "rename" ? openRename() : action(op, tab)}>
        <Glyph className="size-3.5" />{msg(label)}
      </ContextMenuItem>
    );
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={fixed}>
        <div
          ref={drop.setNodeRef}
          className="workspace-tab"
          data-tab-id={tab.id}
          onPointerEnter={prepare}
          onFocus={prepare}
          data-kind={tab.contentType}
          data-before={drop.isOver && !drag.isDragging}
          data-active={active}
          data-pinned={!!tab.isPinned}
          data-preview={!!tab.isPreview}
          data-renaming={rename !== null}
          style={{ opacity: drag.isDragging ? 0.5 : 1 }}
        >
          {rename !== null ? (
            <div className="workspace-tab-editing">
              {leading}
              <Input
                ref={setRenameInput}
                density="compact"
                data-tab-rename-input="true"
                aria-label={msg("Rename tab ") + label}
                className="min-w-0 flex-1"
                spellCheck={false}
                value={rename}
                onChange={event => setRename(event.target.value)}
                onBlur={finishRename}
                onPointerDown={event => event.stopPropagation()}
                onMouseDown={event => event.stopPropagation()}
                onClick={event => event.stopPropagation()}
                onDoubleClick={event => event.stopPropagation()}
                onAuxClick={event => event.stopPropagation()}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelRename();
                  } else if (event.key === "Enter") {
                    event.preventDefault();
                    event.stopPropagation();
                    finishRename();
                  }
                }}
              />
            </div>
          ) : (
            <>
              <Hint label={comparison ?? label}>
                <button
                  ref={drag.setNodeRef}
                  onDragStart={event => event.preventDefault()}
                  {...drag.listeners}
                  {...drag.attributes}
                  role="tab"
                  aria-label={label}
                  aria-description={comparison}
                  aria-selected={active}
                  onClick={event => {
                    if (event.detail === 1) clickedPreview.current = !!tab.isPreview;
                    action("select", tab);
                  }}
                  onDoubleClick={event => {
                    event.stopPropagation();
                    if (fixed) return;
                    if (tab.isPreview) action("promote", tab);
                    else if (!clickedPreview.current) openRename();
                  }}
                >
                  {contents}
                </button>
              </Hint>
              {!fixed && <button
                className="tab-close"
                aria-label={msg("Close ") + label}
                onClick={() => action("close", tab)}
              >
                {!tab.isPinned && dirtyMark}
                <X size={11} />
              </button>}
            </>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="tab-menu" onCloseAutoFocus={event => { if (rename !== null) event.preventDefault(); }}>
        {item("Change Title", "rename", Pencil)}
        {item(tab.isPinned ? "Unpin" : "Pin", "pin", Pin)}
        <div className="px-2.5 py-1.5">
          <div className="mb-1.5 text-2xs font-semibold text-muted-foreground">{msg("Tab Color")}</div>
          <div className="flex flex-wrap gap-2">{Object.entries(colors).map(([name, value]) => (
            <ContextMenuItem key={name} aria-label={msg(name)}
              className={"relative size-4 min-w-4 rounded-full border p-0 " + (value ? "border-transparent " : "border-muted-foreground/50 ") +
                ((tab.color ?? "") === value || tab.color === name.toLowerCase() ? "ring-1 ring-foreground/70 ring-offset-1 ring-offset-popover" : "")}
              style={{ backgroundColor: value || undefined }} onSelect={() => action("color", tab, value)}>
              {!value && <span className="absolute block h-px w-3 rotate-45 bg-muted-foreground/80" />}
            </ContextMenuItem>))}</div>
        </div>
        <ContextMenuSeparator />
        {item("Duplicate", "duplicate", Copy)}
        {canSplit && item("Split right", "horizontal", Columns2)}
        {canSplit && item("Split down", "vertical", Rows2)}
        {groups.length > 1 && <ContextMenuSub>
          <ContextMenuSubTrigger><SquareArrowRight className="size-3.5" />{msg("Move to…")}</ContextMenuSubTrigger>
          <ContextMenuSubContent>{groups.map((group, i) => group.id !== tab.groupId &&
            <ContextMenuItem key={group.id} onSelect={() => action("move", tab, group.id)}>{msg("Pane ")}{i + 1}</ContextMenuItem>)}</ContextMenuSubContent>
        </ContextMenuSub>}
        {thread && agents.some(a=>a.id!==provider) && <ContextMenuSub><ContextMenuSubTrigger><ArrowRightLeft className="size-3.5" />{msg("Hand off to agent")}</ContextMenuSubTrigger>
          <ContextMenuSubContent>{agents.filter(a=>a.id!==provider).map(a=><ContextMenuItem key={a.id} onSelect={()=>action("handoff",tab,a.id)}>{a.name}</ContextMenuItem>)}</ContextMenuSubContent>
        </ContextMenuSub>}
        <ContextMenuSeparator />
        {item("Close", "close")}
        {item("Close Others", "close-others", CopyX)}
        {thread && item("Archive chat", "archive", Archive)}
        {thread && !thread.worktree && item("Delete chat…", "delete", Trash2, "destructive")}
        {tab.contentType === "editor" && (
          <>
            {item("Copy Path", "path", Copy)}
            {item("Copy Relative Path", "relative", Copy)}
            {!tab.location?.markdownPreview && /\.(md|mdx|markdown)$/i.test(tab.entityId) &&
              item("Open Markdown Preview", "markdown", FileCode)}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
export function TabBar({
  top, topLeft, leading, trailing,
  group,
  tabs,agents,groups,
  focused,
  createMenu,
  paneMenu,
  showCreate,
  onCreate,
  action,
  canSplit,
  canClosePane,
}: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const [room, setRoom] = useState<"tiny" | "tight" | "mid" | "wide">();
  const lead = !!topLeft;
  const historyInMenu = lead && room === "tiny";
  const homeInMenu = lead && (room === "tight" || room === "tiny");
  const arrows = !narrow && tabs.length > 1 && overflow;
  const drop = useDroppable({ id: "strip:" + group.id });
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      const limit = el.scrollWidth - el.clientWidth;
      if (limit <= 0) return;
      const horizontal = Math.abs(event.deltaX) >= Math.abs(event.deltaY);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1;
      const delta = (horizontal ? event.deltaX : event.deltaY) * unit;
      event.preventDefault();
      el.scrollLeft = Math.max(0, Math.min(limit, el.scrollLeft + delta));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  useLayoutEffect(() => {
    const bar = strip.current?.closest<HTMLElement>(".workspace-tab-bar");
    if (!bar) return;
    const measure = () => {
      if (!bar.clientWidth) return;
      const style = getComputedStyle(bar);
      const inset = lead ? parseFloat(style.paddingInlineStart) - 8 : 0;
      const actions = bar.querySelector<HTMLElement>(".tab-bar-actions");
      const reserved = actions ? actions.offsetWidth + parseFloat(style.paddingInlineEnd) - 8 : 0;
      const available = bar.clientWidth - inset - reserved;
      const free = available - (lead ? 92 : 0);
      setNarrow(free < 280);
      setRoom(available < 145 ? "tiny" : available < 200 ? "tight" : free >= 680 ? "wide" : free >= 440 ? "mid" : undefined);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [lead]);
  useEffect(() => {
    const el = strip.current;
    if (!el || narrow) return;
    const revealActive = () => {
      el.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    revealActive();
    const observer = new ResizeObserver(revealActive);
    observer.observe(el);
    return () => observer.disconnect();
  }, [group.activeTabId, narrow]);
  useEffect(() => {
    const el = strip.current;
    if (!el || narrow || tabs.length < 2) {
      setOverflow(false);
      return;
    }
    const measure = () => {
      const arrow = el.previousElementSibling;
      const reserved = arrow?.classList.contains("tab-scroll-button")
        ? 2 * (el.getBoundingClientRect().left - arrow.getBoundingClientRect().left + parseFloat(getComputedStyle(arrow).marginLeft))
        : 0;
      setOverflow(el.scrollWidth > el.clientWidth + reserved + 1);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tabs, narrow]);
  return (
    <div
      className="workspace-tab-bar"
      data-split={canClosePane}
      data-top={top || undefined}
      data-lead={lead || undefined}
      data-room={room}
      data-narrow={narrow || undefined}
      data-focused={focused}
      ref={drop.setNodeRef}
    >
      {lead && !historyInMenu && <ShellHistory />}
      {!homeInMenu && leading?.(false)}
      {arrows && (
        <button
          className="tab-scroll-button"
          aria-label={msg("Scroll tabs left")}
          onClick={() => strip.current?.scrollBy(-100, 0)}
        >
          <ChevronLeft size={14} />
        </button>
      )}
      <div
        className="workspace-tab-strip pill-host"
        role="tablist"
        ref={strip}
      >
        {tabs.map((t) => (
          <TabButton
            key={t.id}
            groups={groups}
            agents={agents}
            tab={t}
            active={group.activeTabId === t.id}
            action={action}
            canSplit={canSplit}
          />
        ))}
        <MovingPill selector=':scope > [data-active="true"]' watch="data-active" />
      </div>
      {arrows && (
        <button
          className="tab-scroll-button"
          aria-label={msg("Scroll tabs right")}
          onClick={() => strip.current?.scrollBy(100, 0)}
        >
          <ChevronRight size={14} />
        </button>
      )}
      <DropdownMenu modal={false} open={showCreate} onOpenChange={onCreate}>
        <DropdownMenuTrigger asChild>
          <button aria-label={msg("New tab")}>
            <Plus size={16} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
          {createMenu}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button className="tab-pane-actions" aria-label={msg("Pane actions")}>
            <Ellipsis size={16} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="bottom" sideOffset={4} className="tab-menu">
          {historyInMenu && <ShellHistory menu />}
          {homeInMenu && <>{leading?.(true)}<DropdownMenuSeparator /></>}
          {narrow && tabs.length > 1 && (
            <>
              <DropdownMenuLabel>{msg("Tabs")}</DropdownMenuLabel>
              {tabs.map(tab => (
                <TabMenuItem key={tab.id} tab={tab} active={tab.id === group.activeTabId} select={() => action("select", tab)} />
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          {canSplit && (
            <DropdownMenuItem onSelect={() => action("new-split")}>
              <Columns2 className="size-4" />
              {msg("Split right")}
            </DropdownMenuItem>
          )}
          {paneMenu}
          {paneMenu && canClosePane && <DropdownMenuSeparator />}
          {canClosePane && (
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => action("close-pane")}
            >
              <X className="size-4" />
              {msg("Close split pane")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {trailing}
    </div>
  );
}
