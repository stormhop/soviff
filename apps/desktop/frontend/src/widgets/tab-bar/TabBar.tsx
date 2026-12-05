import { msg } from "../../shared/i18n/use-translate";
import { chatDisplayTitle } from "../../entities/provider/model/types";
import { DockToggle, TitlebarSpacer } from "../app-shell/ui/ShellChrome";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { AgentStateDot } from "../../shared/ui/agent-state-dot";
import { Input } from "../../shared/ui/input";
import { dirtyTabPaths, useDirty } from "../editor/buffers";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import {
  Terminal,
  Globe,
  FileCode,
  GitCompareArrows,
  MessageSquare,
  Plus,
  Ellipsis,
  X,
  Archive, Trash2, Pencil, Copy, CopyX, Pin, Columns2, Rows2,
  ChevronLeft,
  ChevronRight,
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
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import type {
  Tab,
  TabGroup,
} from "../../entities/workspace-layout/model/layout";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";

export const tabIcons = {
  terminal: Terminal,
  browser: Globe,
 "git-graph":GitCompareArrows,"check-details":FileCode,
  editor: FileCode,
  diff: GitCompareArrows,
  "agent-session": MessageSquare,
};
const colors = { None: "", Blue: "#3b82f6", Purple: "#a855f7", Pink: "#ec4899", Red: "#ef4444", Orange: "#f97316", Yellow: "#eab308", Green: "#22c55e", Teal: "#14b8a6", Gray: "#9ca3af" };
type Props = {
  topLeft: boolean;
  topRight: boolean;
  group: TabGroup;
  groups: TabGroup[];
  tabs: Tab[];
  agents:{id:string;name:string}[];
  focused: boolean;
  createMenu: ReactNode;
  showCreate: boolean;
  onCreate: (open: boolean) => void;
  action: (action: string, tab?: Tab, value?: string) => void;
  canSplit: boolean;
  canClosePane: boolean;
};
function defaultTabLabel(tab: Tab) {
  if (tab.contentType === "terminal") {
    const number = /^Terminal (\d+)$/.exec(tab.label)?.[1];
    if (number) return msg("Terminal {{number}}", { number });
  }
  if (tab.contentType === "browser" && tab.label === "Browser") return msg("Browser");
  return tab.label;
}

function TabButton({
  tab,
  active,
  action,
  canSplit,agents,groups,
}: Pick<Props, "action" | "canSplit" | "agents" | "groups"> & { tab: Tab; active: boolean }) {
  const dirty = useDirty(s => dirtyTabPaths(tab, s).length > 0);
  const drop = useDroppable({ id: "before:" + tab.id });
  const thread = useThreadsStore((s) =>
    tab.contentType === "agent-session"
      ? s.threadsById[tab.entityId]
      : undefined,
  );
  const defaultProvider = useSettingsStore(s => s.settings.provider);
  const provider = thread?.provider || tab.agentSessionAgent || defaultProvider;
  const providerAgent = agents.find((agent) => agent.id === provider);
  const providerIcon = providerAgent?.name.toLowerCase().includes("antigravity") ? "antigravity" : provider;
  const Icon = tabIcons[tab.contentType],
    label = tab.customLabel ?? (thread ? chatDisplayTitle(thread.title, providerAgent?.name, provider) : tab.generatedLabel ?? defaultTabLabel(tab));
  const contents = (
    <>
      {tab.contentType === "agent-session" ? (
        <>
          <AgentStateDot status={thread?.status ?? "idle"} />
          <AgentIcon agent={providerIcon} />
        </>
      ) : tab.contentType === "terminal" ? (
        <span aria-hidden="true" className="font-mono">$</span>
      ) : <Icon size={14} />}
      <span className="tab-name">{label}</span>
      {dirty && <span aria-label={msg("Unsaved changes")}>●</span>}
      {tab.color && <i style={{ background: tab.color }} />}
      {thread?.unread && !active && <span aria-label={msg("Unread")}>•</span>}
      {tab.isPinned && <span aria-label={msg("Pinned")}>•</span>}
    </>
  );
  const drag = useDraggable({ id: tab.id, data: { group: tab.groupId, contents } });
  const [rename, setRename] = useState<string | null>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (rename !== null && document.activeElement !== renameInput.current) {
      renameInput.current?.focus();
      renameInput.current?.select();
    }
  }, [rename]);
  function finishRename() {
    if (rename !== null) action("rename", tab, rename);
    setRename(null);
  }
  function item(label: string, op: string, Glyph = X) {
    return (
      <ContextMenuItem onSelect={() => op === "rename" ? setRename(tab.customLabel ?? thread?.title ?? tab.generatedLabel ?? tab.label) : action(op, tab)}>
        <Glyph className="size-3.5" />{msg(label)}
      </ContextMenuItem>
    );
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={drop.setNodeRef}
          className="workspace-tab"
          data-tab-id={tab.id}
          data-kind={tab.contentType}
          data-before={drop.isOver && !drag.isDragging}
          data-active={active}
          data-preview={!!tab.isPreview}
          style={{ opacity: drag.isDragging ? 0.5 : 1 }}
        >
          {rename !== null ? <Input ref={renameInput} density="compact" aria-label={msg("Rename tab ") + label}
            value={rename} onChange={event => setRename(event.target.value)} onBlur={finishRename}
            onKeyDown={event => {
              if (event.key === "Escape") { event.preventDefault(); setRename(null); }
              if (event.key === "Enter") { event.preventDefault(); finishRename(); }
            }} /> : <button
            ref={drag.setNodeRef}
            onDragStart={event => event.preventDefault()}
            {...drag.listeners}
            {...drag.attributes}
            role="tab"
            aria-label={label}
            aria-selected={active}
            onClick={() => action("select", tab)}
            onDoubleClick={() => action("promote", tab)}
          >
            {contents}
          </button>}
          <button
            className="tab-close"
            aria-label={msg("Close ") + label}
            onClick={() => action("close", tab)}
          >
            <X size={12} />
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={event => { if (renameInput.current) event.preventDefault(); }}>
        {thread && agents.some(a=>a.id!==provider) && <ContextMenuSub><ContextMenuSubTrigger>{msg("Hand off to agent")}</ContextMenuSubTrigger>
          <ContextMenuSubContent>{agents.filter(a=>a.id!==provider).map(a=><ContextMenuItem key={a.id} onSelect={()=>action("handoff",tab,a.id)}>{a.name}</ContextMenuItem>)}</ContextMenuSubContent>
        </ContextMenuSub>}
        {item(tab.isPinned ? "Unpin" : "Pin", "pin", Pin)}
        {item("Duplicate", "duplicate", Copy)}
        {canSplit && item("Split right", "horizontal", Columns2)}
        {canSplit && item("Split down", "vertical", Rows2)}
        {groups.length > 1 && <ContextMenuSub>
          <ContextMenuSubTrigger>{msg("Move to…")}</ContextMenuSubTrigger>
          <ContextMenuSubContent>{groups.map((group, i) => group.id !== tab.groupId &&
            <ContextMenuItem key={group.id} onSelect={() => action("move", tab, group.id)}>{msg("Pane ")}{i + 1}</ContextMenuItem>)}</ContextMenuSubContent>
        </ContextMenuSub>}
        <ContextMenuSeparator />
        {item("Close", "close")}
        {item("Close Others", "close-others", CopyX)}
        {thread && item("Archive chat", "archive", Archive)}
        {thread && !thread.worktree && item("Delete chat…", "delete", Trash2)}
        <ContextMenuSeparator />
        {item("Change Title", "rename", Pencil)}
        <div className="px-2.5 py-1.5">
          <div className="mb-1.5 text-2xs font-semibold text-muted-foreground">{msg("Tab Color")}</div>
          <div className="flex flex-wrap gap-2">{Object.entries(colors).map(([name, value]) => (
            <ContextMenuItem key={name} aria-label={msg(name)} title={msg(name)}
              className={"relative size-4 min-w-4 rounded-full border p-0 " + (value ? "border-transparent " : "border-muted-foreground/50 ") +
                ((tab.color ?? "") === value || tab.color === name.toLowerCase() ? "ring-1 ring-foreground/70 ring-offset-1 ring-offset-popover" : "")}
              style={{ backgroundColor: value || undefined }} onSelect={() => action("color", tab, value)}>
              {!value && <span className="absolute block h-px w-3 rotate-45 bg-muted-foreground/80" />}
            </ContextMenuItem>))}</div>
        </div>
        {tab.contentType === "editor" && (
          <>
            {item("Copy Path", "path", Copy)}
            {item("Copy Relative Path", "relative", Copy)}
            {/\.md$/i.test(tab.entityId) &&
              item("Open Markdown Preview", "markdown", FileCode)}
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
export function TabBar({
  topLeft, topRight,
  group,
  tabs,agents,groups,
  focused,
  createMenu,
  showCreate,
  onCreate,
  action,
  canSplit,
  canClosePane,
}: Props) {
  const sideOpen = useWorkspaceStore(s => s.sidebarOpen);
  const dockOpen = useWorkspaceStore(s => s.dockOpen);
  const strip = useRef<HTMLDivElement>(null),
    [overflow, setOverflow] = useState(false);
  const drop = useDroppable({ id: "strip:" + group.id });
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block: "nearest", inline: "nearest"});
  }, [group.activeTabId]);
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const measure = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tabs]);
  return (
    <div
      className="workspace-tab-bar"
      data-dismiss-main-overlay=""
      data-split={canClosePane}
      data-focused={focused}
      ref={drop.setNodeRef}
    >
      {topLeft && !sideOpen && <TitlebarSpacer />}
      {overflow && (
        <button
          className="tab-scroll-button"
          aria-label={msg("Scroll tabs left")}
          onClick={() => strip.current?.scrollBy(-100, 0)}
        >
          <ChevronLeft size={14} />
        </button>
      )}
      <div
        className="workspace-tab-strip"
        role="tablist"
        ref={strip}
        onWheel={(e) => {
          if (strip.current) strip.current.scrollLeft += e.deltaY;
        }}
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
      </div>
      {overflow && (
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
            <Plus size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">{createMenu}</DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="tab-pane-actions" aria-label={msg("Pane actions")}>
            <Ellipsis size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {canSplit && (
            <DropdownMenuItem onSelect={() => action("new-split")}>{msg("New split")}</DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={!canClosePane}
            onSelect={() => action("collapse")}
          >
            {msg("Collapse pane")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canClosePane}
            onSelect={() => action("close-pane")}
          >
            {msg("Close split pane")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {topRight && !dockOpen && <DockToggle />}
    </div>
  );
}
