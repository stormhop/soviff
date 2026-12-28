import { portablePath } from "../../shared/lib/local-path";
import { msg } from "../../shared/i18n/use-translate";
import { memo, useState } from "react";
import {
  ArrowUpRight,
  Copy,
  FileJson,
  FolderOpen,
  MessageSquarePlus,
  MessagesSquare,
  MoreHorizontal,
  Play,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { Hint } from "../../shared/ui/Hint";
import { Button } from "../../shared/ui/button";
import { AgentIcon } from "../../shared/ui/agent-icon";
import * as Menu from "../../shared/ui/dropdown-menu";
import * as Context from "../../shared/ui/context-menu";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import {
  SidebarStatus,
  sidebarState,
} from "../sidebar/ui/SidebarStatus";
import type {
  Project,
  Workspace,
} from "../../entities/workspace/model/generated-workspace";
import { SessionTranscript } from "./SessionTranscript";
import type { Row } from "./session-library";
import { chatStatus } from "../../entities/session/model/chat-status";

export type WorktreeStatus = "current" | "active" | "archived" | "missing";

type Props = {
  ws: string;
  row: Row;
  showProject: boolean;
  selected: boolean;
  onTrash?: () => void;
  busy: boolean;
  age: string;
  project?: Project;
  workspace?: Workspace;
  status: WorktreeStatus;
  originalPane: boolean;
  restore: boolean;
  providers: { id: string; name: string }[];
  command?: string;
  onOpen: () => void;
  onResumeInNewChat?: () => void;
  onResumeInTerminal?: () => void;
  onHandoff: (provider: string) => void;
  onJumpToWorktree?: () => void;
  onDelete?: () => void;
  copy: (value: string, label: string) => void;
};

export function needsRestore(row: Row, workspace?: Workspace) {
  if (row.kind === "agent") return !row.session.chatId;
  return !!row.archived || !workspace || workspace.isArchived;
}

export const SessionHistoryRow = memo(function SessionHistoryRow({
  ws,
  row,
  showProject,
  selected,
  onTrash,
  busy,
  age,
  project,
  workspace,
  status,
  originalPane,
  restore,
  providers,
  command,
  onOpen,
  onResumeInNewChat,
  onResumeInTerminal,
  onHandoff,
  onJumpToWorktree,
  onDelete,
  copy,
}: Props) {
  const thread = useThreadsStore((state) => (row.kind === "chat" ? state.threadsById[row.id] : undefined));
  const state = sidebarState(thread ? chatStatus(thread) : "", thread?.unread);
  const [reading, setReading] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const raw = row.kind === "agent" ? row.session : undefined;
  const id = row.kind === "chat" ? row.id : row.session.id;
  const disk = row.kind === "chat" ? row.disk : row.session;
  const missing = row.kind === "chat" && !row.workspaceId;
  const canResume = missing ? row.archived === true : !raw || Boolean(raw.messages || raw.chatId);
  const folderWorkspace = workspace?.kind === "folder";
  const resumeLabel = folderWorkspace ? msg("Resume in Folder") : msg("Resume in Worktree");
  const folderName = portablePath(row.folder).split("/").filter(Boolean).at(-1);
  const latest = row.latestMessage?.replace(/^(user|assistant|tool|system|you|agent)\s*:\s*/i, "");
  const excerpt = [row.evidence, latest, row.preview].find((text) => text && text.trim() !== row.title.trim());
  const detail = [
    showProject && (project?.displayName || folderName || msg("Unknown folder")),
    excerpt || workspace?.branch || raw?.branch,
  ].filter(Boolean).join(" · ");
  const resume = () => {
    if (!busy && canResume) onOpen();
  };
  const select = () => {
    if (!restore) resume();
    else if (row.hasMessages) setReading(true);
  };
  function actions(context: boolean) {
    const Item = context ? Context.ContextMenuItem : Menu.DropdownMenuItem;
    const Separator = context ? Context.ContextMenuSeparator : Menu.DropdownMenuSeparator;
    const Sub = context ? Context.ContextMenuSub : Menu.DropdownMenuSub;
    const Trigger = context ? Context.ContextMenuSubTrigger : Menu.DropdownMenuSubTrigger;
    const Content = context ? Context.ContextMenuSubContent : Menu.DropdownMenuSubContent;
    return (
      <>
        {status !== "current" && onJumpToWorktree && (
          <Item disabled={!onJumpToWorktree} onSelect={onJumpToWorktree}>
            <FolderOpen className="size-3.5" />
            {folderWorkspace ? msg("Jump to Folder") : msg("Jump to Worktree")}
          </Item>
        )}
        <Item disabled={busy || !canResume} onSelect={resume}>
          <Play className="size-3.5" />
          {resumeLabel}
        </Item>
        {onResumeInNewChat && (
          <Item disabled={busy || missing || !row.hasMessages} onSelect={onResumeInNewChat}>
            <MessagesSquare className="size-3.5" />
            {msg("Resume in New Chat")}
          </Item>
        )}
        {onResumeInTerminal && (
          <Item disabled={busy} onSelect={onResumeInTerminal}>
            <SquareTerminal className="size-3.5" />
            {msg("Resume in New Terminal")}
          </Item>
        )}
        {command && (
          <Item onSelect={() => copy(command, msg("Resume command"))}>
            <Copy className="size-3.5" />
            {msg("Copy Resume Command")}
          </Item>
        )}
        {providers.length > 0 && (
          <>
            <Separator />
            <Sub>
              <Trigger disabled={busy || missing || !row.hasMessages}>
                <MessageSquarePlus className="size-3.5" />
                {msg("Hand off to agent")}
              </Trigger>
              <Content>
                {providers.map((p) => (
                  <Item key={p.id} onSelect={() => onHandoff(p.id)}>
                    <AgentIcon agent={p.name.toLowerCase().includes("antigravity") ? "antigravity" : p.id} />
                    {p.name}
                  </Item>
                ))}
              </Content>
            </Sub>
          </>
        )}
        <Separator />
        <Item disabled={!row.hasMessages} onSelect={() => setReading(true)}>
          <FileJson className="size-3.5" />
          {msg("Open Log")}
        </Item>
        <Separator />
        <Item onSelect={() => copy(id, msg("Session ID"))}>
          <Copy className="size-3.5" />
          {msg("Copy Session ID")}
        </Item>
        {disk?.path && (
          <Item onSelect={() => copy(disk.path, msg("Log path"))}>
            <Copy className="size-3.5" />
            {msg("Copy Log Path")}
          </Item>
        )}
        {(onDelete || onTrash) && <Separator />}
        {onDelete && (
          <Item variant="destructive" disabled={busy} onSelect={onDelete}>
            <Trash2 className="size-3.5" />
            {msg("Delete chat")}
          </Item>
        )}
        {onTrash && (
          <Item variant="destructive" disabled={busy} onSelect={onTrash}>
            <Trash2 className="size-3.5" />
            {msg("Move session to Trash")}
          </Item>
        )}
      </>
    );
  }
  const restoreLabel = raw ? msg("Import") : msg("Reopen tab");
  return (
    <Context.ContextMenu onOpenChange={setContextOpen}>
      <Context.ContextMenuTrigger asChild>
        <div className="history-row" data-selected={selected} data-session-key={row.key} onClick={select}>
          <AgentIcon agent={row.agent} className="size-4" />
          <button
            type="button"
            className="history-name"
            aria-current={selected || undefined}
            aria-label={row.title}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                resume();
              }
            }}
          >
            <b>{row.title}</b>
            {detail && <small>{detail}</small>}
          </button>
          <span className="history-state">
            {originalPane && state !== "idle" && <SidebarStatus state={state} />}
            {raw && <span className="history-cli">CLI</span>}
            <time dateTime={row.when}>{age}</time>
          </span>
          <div className="history-row-actions" onClick={(event) => event.stopPropagation()}>
            {restore && (
              <Hint label={restoreLabel}>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={restoreLabel + ": " + row.title}
                  disabled={busy || !canResume}
                  onClick={resume}
                >
                  <ArrowUpRight />
                </Button>
              </Hint>
            )}
            <Menu.DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
              <Menu.DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-xs" aria-label={msg("Actions for ") + row.title}>
                  <MoreHorizontal />
                </Button>
              </Menu.DropdownMenuTrigger>
              {moreOpen && <Menu.DropdownMenuContent align="end">{actions(false)}</Menu.DropdownMenuContent>}
            </Menu.DropdownMenu>
          </div>
        </div>
      </Context.ContextMenuTrigger>
      {contextOpen && <Context.ContextMenuContent>{actions(true)}</Context.ContextMenuContent>}
      {reading && (
        <SessionTranscript
          ws={ws}
          id={raw ? undefined : id}
          path={raw?.path}
          title={row.title}
          folder={row.folder}
          close={() => setReading(false)}
        />
      )}
    </Context.ContextMenu>
  );
});

export function timeAgo(iso: string, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return msg("Unknown time");
  const diff = now - t;
  if (diff < 60_000) return msg("Just now");
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return minutes + msg("m ago");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + msg("h ago");
  const days = Math.floor(hours / 24);
  if (days < 30) return days + msg("d ago");
  const months = Math.floor(days / 30);
  if (months < 12) return months + msg("mo ago");
  return Math.floor(months / 12) + msg("y ago");
}
