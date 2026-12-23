import { portablePath } from "../../shared/lib/local-path";
import { msg } from "../../shared/i18n/use-translate";
import { memo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ArrowLeft,
  GitBranch,
  Copy,
  FileJson,
  FileText,
  Folder,
  ArchiveRestore,
  FolderOpen,
  LocateFixed,
  MessageSquarePlus,
  MessagesSquare,
  MoreHorizontal,
  Play,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { DiffStat } from "../../shared/ui/DiffStat";
import { Hint } from "../../shared/ui/Hint";
import { Button } from "../../shared/ui/button";
import { api } from "../../shared/api/client";
import { AgentIcon } from "../../shared/ui/agent-icon";
import * as Menu from "../../shared/ui/dropdown-menu";
import * as Context from "../../shared/ui/context-menu";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import {
  SidebarStatus,
  sidebarState,
} from "../../widgets/sidebar/ui/SidebarStatus";
import type {
  Project,
  Workspace,
} from "../../entities/workspace/model/generated-workspace";
import { roleLabel, SessionTranscript } from "./SessionTranscript";
import type { Row } from "./session-library";

export type WorktreeStatus = "current" | "active" | "archived" | "missing";

type Props = {
  ws: string;
  row: Row;
  showLocation: boolean;
  includeContext: boolean;
  closed: boolean;
  selected: boolean;
  onBack: () => void;
  onTrash?: () => void;
  expanded: boolean;
  preview: boolean;
  busy: boolean;
  age: string;
  agentLabel: string;
  project?: Project;
  workspace?: Workspace;
  status: WorktreeStatus;
  originalPane: boolean;
  providers: { id: string; name: string }[];
  command?: string;
  onToggle: () => void;
  onOpen: () => void;
  onResumeInNewChat?: () => void;
  onResumeInTerminal?: () => void;
  onHandoff: (provider: string) => void;
  onJumpToPane?: () => void;
  onJumpToWorktree?: () => void;
  onDelete?: () => void;
  copy: (value: string, label: string) => void;
};

type Preview = {
  files?: { path: string; added?: number; deleted?: number }[];
  firstPrompt: string;
  messages: { role: string; text: string }[];
};

function SessionHistoryDetails({
  ws,
  row,
  agentLabel,
  copy,
  onOpenLog,
}: Pick<Props, "ws" | "row" | "agentLabel" | "copy"> & {
  onOpenLog: () => void;
}) {
  const preview = useQuery({
    queryKey: ["session-preview", ws, row.key, row.when],
    queryFn: ({ signal }) =>
      api<Preview>(
        "sessions/preview",
        {
          workspaceId: ws,
          ...(row.kind === "agent"
            ? { path: row.session.path }
            : { id: row.id }),
        },
        signal,
      ),
    enabled: row.hasMessages,
    staleTime: 60_000,
  });
  const [expanded, setExpanded] = useState(false);
  const firstPrompt = preview.data?.firstPrompt || row.preview;
  const messages = preview.data?.messages ?? [];
  const firstIsShown =
    messages[0]?.role.toLowerCase() === "user" &&
    (messages[0].text === firstPrompt ||
      (messages[0].text.length >= 800 &&
        firstPrompt.startsWith(messages[0].text)));
  const turns = firstIsShown ? messages.slice(1) : messages;
  if (!row.hasMessages)
    return (
      <p className="agents-empty">{msg("No conversation preview available")}</p>
    );
  return (
    <div className="agents-preview-scroll">
      {firstPrompt && (
        <section className="agents-first" aria-label={msg("First prompt")}>
          <div className="agents-role">
            {msg("You")}
            <Hint label={msg("Copy first prompt")}>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={msg("Copy first prompt")}
                onClick={() => copy(firstPrompt, msg("First prompt"))}
              >
                <Copy className="size-3.5" />
              </Button>
            </Hint>
          </div>
          <p>
            {firstPrompt.length > 650 && !expanded
              ? firstPrompt.slice(0, 650) + "…"
              : firstPrompt}
            {firstPrompt.length > 650 && (
              <Button
                size="xs"
                variant="link"
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? msg("Show less") : msg("Show more")}
              </Button>
            )}
          </p>
        </section>
      )}
      <section aria-label={msg("Latest turns")} className="agents-turns">
        {turns.map((message, index) => {
          const user = message.role.toLowerCase() === "user";
          return (
            <div key={index} data-user={user}>
              <div className="agents-role">
                {user ? (
                  roleLabel(message.role)
                ) : (
                  <>
                    <AgentIcon agent={row.agent} />
                    {agentLabel}
                  </>
                )}
              </div>
              <p>{message.text}</p>
            </div>
          );
        })}
        {preview.isLoading && <p className="loading-cue">{msg("Loading…")}</p>}
        {preview.error && <p role="alert">{preview.error.message}</p>}
      </section>
      {preview.data?.files?.map((file) => (
        <div key={file.path} className="agents-preview-file">
          <FileText size={14} />
          <span>{file.path}</span>
          <DiffStat added={file.added} deleted={file.deleted} hideZero />
        </div>
      ))}
      <Button size="xs" variant="ghost-muted" onClick={onOpenLog}>
        <FileJson />
        {msg("View Log")}
      </Button>
    </div>
  );
}

export const SessionHistoryRow = memo(function SessionHistoryRow({
  ws,
  row,
  showLocation,
  includeContext,
  closed,
  selected,
  onBack,
  onTrash,
  expanded,
  preview,
  busy,
  age,
  agentLabel,
  project,
  workspace,
  status,
  originalPane,
  providers,
  command,
  onToggle,
  onOpen,
  onResumeInNewChat,
  onResumeInTerminal,
  onHandoff,
  onJumpToPane,
  onJumpToWorktree,
  onDelete,
  copy,
}: Props) {
  const thread = useThreadsStore((state) => (row.kind === "chat" ? state.threadsById[row.id] : undefined));
  const state = sidebarState(thread?.status || "", thread?.unread);
  const stateLabels: Record<string, string> = {
    idle: "Idle",
    working: "Working",
    needs: "Needs attention",
    blocked: "Blocked",
    failed: "Failed",
    unread: "Unread",
  };
  const [reading, setReading] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const raw = row.kind === "agent" ? row.session : undefined;
  const id = row.kind === "chat" ? row.id : row.session.id;
  const disk = row.kind === "chat" ? row.disk : row.session;
  const model = row.meta;
  const missing = row.kind === "chat" && !row.workspaceId;
  const canResume = missing ? row.archived === true : !raw || Boolean(raw.messages || raw.chatId);
  const latest = row.latestMessage?.replace(/^(user|assistant|tool|system|you|agent)\s*:\s*/i, "");
  const folderWorkspace = workspace?.kind === "folder";
  const resumeLabel = folderWorkspace ? msg("Resume in Folder") : msg("Resume in Worktree");
  const branch = workspace?.branch || raw?.branch;
  const folderName = portablePath(row.folder).split("/").filter(Boolean).at(-1);
  const location = project?.displayName || folderName || msg("Unknown folder");
  const path = row.folder.replace(/^\/Users\/[^/]+/, "~");
  const excerpt = [row.evidence, latest, row.preview].find((text) => text && text.trim() !== row.title.trim());
  const context = [location, branch, agentLabel].filter(Boolean).join(" · ");
  const reopen = closed && !originalPane && !raw && !missing && canResume;
  const resume = () => {
    if (!busy && canResume) onOpen();
  };
  function actions(context: boolean) {
    const Item = context ? Context.ContextMenuItem : Menu.DropdownMenuItem;
    const Separator = context ? Context.ContextMenuSeparator : Menu.DropdownMenuSeparator;
    const Sub = context ? Context.ContextMenuSub : Menu.DropdownMenuSub;
    const Trigger = context ? Context.ContextMenuSubTrigger : Menu.DropdownMenuSubTrigger;
    const Content = context ? Context.ContextMenuSubContent : Menu.DropdownMenuSubContent;
    return (
      <>
        {originalPane && onJumpToPane && (
          <Item onSelect={onJumpToPane}>
            <LocateFixed className="size-3.5" />
            {msg("Jump to Original Pane")}
          </Item>
        )}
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
  const openLabel =
    missing && canResume
      ? msg("Open original project")
      : row.kind === "agent" && !raw?.chatId
        ? msg("Import")
        : originalPane
          ? msg("Go to tab")
          : msg("Open as tab");
  const menu = (
    <Menu.DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
      <Menu.DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={preview ? msg("Session actions") : msg("Actions for ") + row.title}
        >
          <MoreHorizontal size={14} />
        </Button>
      </Menu.DropdownMenuTrigger>
      {moreOpen && <Menu.DropdownMenuContent align="end">{actions(false)}</Menu.DropdownMenuContent>}
    </Menu.DropdownMenu>
  );
  return (
    <Context.ContextMenu onOpenChange={setContextOpen}>
      {preview ? (
        <aside
          className="agents-preview"
          data-session-details=""
          role="region"
          aria-label={msg("Session details")}
        >
          <header>
            <div className="agents-heading">
              <Button
                className="agents-back"
                size="icon-xs"
                variant="ghost"
                aria-label={msg("Back to sessions")}
                onClick={onBack}
              >
                <ArrowLeft />
              </Button>
              <strong>{row.title}</strong>
              {menu}
            </div>
            <div className="agents-meta">
              <AgentIcon agent={row.agent} />
              <span>{[agentLabel, model].filter(Boolean).join(" · ")}</span>
              <time dateTime={row.when}>{age}</time>
            </div>
            <Hint label={row.folder}>
              <div className="agents-location">
                <Folder size={14} />
                <span>{project?.displayName || path || location}</span>
                {branch && (
                  <>
                    <GitBranch size={13} />
                    <span>{branch}</span>
                  </>
                )}
                {workspace?.isArchived && <ArchiveRestore size={14} aria-label={msg("Archived worktree")} />}
              </div>
            </Hint>
          </header>
          <SessionHistoryDetails
            ws={ws}
            row={row}
            agentLabel={agentLabel}
            copy={copy}
            onOpenLog={() => setReading(true)}
          />
          <div className="agents-preview-actions">
            <Button size="toolbar" disabled={busy || !canResume} onClick={resume}>
              <ArrowUpRight />
              {openLabel}
            </Button>
            {onResumeInTerminal && (
              <Hint label={msg("Resume in New Terminal")}>
                <Button
                  size="icon-toolbar"
                  variant="outline"
                  aria-label={msg("Resume in New Terminal")}
                  disabled={busy}
                  onClick={onResumeInTerminal}
                >
                  <SquareTerminal />
                </Button>
              </Hint>
            )}
            {onResumeInNewChat && (
              <Hint label={msg("Resume in New Chat")}>
                <Button
                  size="icon-toolbar"
                  variant="outline"
                  aria-label={msg("Resume in New Chat")}
                  disabled={busy || missing || !row.hasMessages}
                  onClick={onResumeInNewChat}
                >
                  <MessageSquarePlus />
                </Button>
              </Hint>
            )}
            {missing && !canResume && <small>{msg("The original workspace is unavailable.")}</small>}
          </div>
        </aside>
      ) : (
        <Context.ContextMenuTrigger asChild>
          <div
            className="agents-row"
            data-selected={selected}
            data-reopen={reopen || undefined}
            data-session-key={row.key}
            onClick={(event) => {
              event.currentTarget.querySelector<HTMLButtonElement>(".agents-name")?.focus({ preventScroll: true });
              onToggle();
            }}
            onDoubleClick={resume}
          >
            <AgentIcon agent={row.agent} className="size-4" />
            <button
              type="button"
              className="agents-name"
              aria-expanded={expanded}
              aria-label={row.title}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  resume();
                }
              }}
            >
              <b>{row.title}</b>
              <small>
                {includeContext || !excerpt ? (
                  context || path || msg("No conversation preview available")
                ) : (
                  <>
                    {showLocation && <span>{location} · </span>}
                    {excerpt}
                  </>
                )}
              </small>
            </button>
            <span className="agents-state">
              {reopen ? (
                <button
                  type="button"
                  className="agents-restore"
                  disabled={busy}
                  aria-label={msg("Reopen tab") + ": " + row.title}
                  onClick={(event) => {
                    event.stopPropagation();
                    resume();
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                >
                  {msg("Reopen tab")}
                  <ArrowUpRight size={13} />
                </button>
              ) : originalPane ? (
                <>
                  <SidebarStatus state={state} />
                  <span>{msg(stateLabels[state])}</span>
                </>
              ) : raw ? (
                <span className="agents-cli">CLI</span>
              ) : (
                <span>{msg("Closed tab")}</span>
              )}
            </span>
            <time dateTime={row.when}>{age}</time>
            <div
              className="agents-row-actions"
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              {!reopen && (
                <Hint label={openLabel}>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={originalPane ? msg("Open original ") + row.title : openLabel + ": " + row.title}
                    disabled={busy || !canResume}
                    onClick={resume}
                  >
                    <ArrowUpRight />
                  </Button>
                </Hint>
              )}
              {menu}
            </div>
          </div>
        </Context.ContextMenuTrigger>
      )}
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
