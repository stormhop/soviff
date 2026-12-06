import { msg } from "../../shared/i18n/use-translate";
import { memo, useId, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  Copy,
  FileJson,
  Folder,
  FolderGit2,
  FolderOpen,
  LocateFixed,
  MessageSquare,
  MessageSquarePlus,
  MessagesSquare,
  MoreHorizontal,
  Play,
  SquareTerminal,
  TextCursorInput,
  Trash2,
} from "lucide-react";
import { Hint } from "../../shared/ui/Hint";
import { Button } from "../../shared/ui/button";
import { api } from "../../shared/api/client";
import { AgentIcon } from "../../shared/ui/agent-icon";
import * as Menu from "../../shared/ui/dropdown-menu";
import * as Context from "../../shared/ui/context-menu";
import { ProjectBadge } from "../../entities/project/ui/ProjectBadge";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import { SessionTranscript } from "./SessionTranscript";
import type { Row } from "./Sessions";

export type WorktreeStatus = "current" | "active" | "archived" | "missing";

type Props = {
  ws: string;
  row: Row;
  scope: "workspace" | "project" | "all";
  expanded: boolean;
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

type Preview = { firstPrompt: string; messages: { role: string; text: string }[] };

const hoverGroup =
  "flex items-center gap-1 transition-[max-width,margin,opacity] max-w-0 -ml-1 overflow-hidden opacity-0 group-hover/session-row:max-w-none group-hover/session-row:ml-0 group-hover/session-row:overflow-visible group-hover/session-row:opacity-100 group-focus-within/session-row:max-w-none group-focus-within/session-row:ml-0 group-focus-within/session-row:overflow-visible group-focus-within/session-row:opacity-100";
const sectionLabel =
  "flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-muted-foreground";
const detailButton = "h-7 shrink-0 px-2.5 text-[11px]";

function SessionHistoryDetails({
  detailsId,
  ws,
  row,
  raw,
  id,
  busy,
  missing,
  canResume,
  resumeLabel,
  resume,
  onResumeInTerminal,
  onResumeInNewChat,
  providers,
  onHandoff,
  onOpenLog,
  worktreeLine,
  folderWorkspace,
  statusBadge,
  worktreeName,
  copy,
}: {
  detailsId: string;
  ws: string;
  row: Row;
  raw?: Extract<Row, { kind: "agent" }>["session"];
  id: string;
  busy: boolean;
  missing: boolean;
  canResume: boolean;
  resumeLabel: string;
  resume: () => void;
  onResumeInTerminal?: () => void;
  onResumeInNewChat?: () => void;
  providers: { id: string; name: string }[];
  onHandoff: (provider: string) => void;
  onOpenLog: () => void;
  worktreeLine: boolean;
  folderWorkspace: boolean;
  statusBadge: string;
  worktreeName: string;
  copy: (value: string, label: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const preview = useQuery({
    queryKey: ["session-preview", ws, row.key, row.when],
    queryFn: ({ signal }) =>
      api<Preview>("sessions/preview", { workspaceId: ws, ...(raw ? { path: raw.path } : { id }) }, signal),
    enabled: row.hasMessages,
    staleTime: 60_000,
  });
  const firstPrompt = preview.data?.firstPrompt || row.preview;
  const turns = preview.data?.messages ?? [];
  return (
    <div
      id={detailsId}
      data-session-details=""
      className="mt-2 min-w-0 cursor-default overflow-hidden rounded-lg border border-sidebar-border/80 bg-background/50 shadow-xs"
      role="region"
      aria-label={msg("Session details")}
    >
      <div className="flex flex-wrap items-center gap-1.5 border-b border-sidebar-border/80 bg-sidebar-accent/15 px-3 py-2">
        <Button size="xs" className={detailButton} disabled={busy || !canResume} onClick={resume}>
          <Play className="size-3.5" />
          {resumeLabel}
        </Button>
        {onResumeInTerminal && (
          <Button
            size="xs"
            variant="secondary"
            className={detailButton}
            disabled={busy}
            onClick={onResumeInTerminal}
          >
            <SquareTerminal className="size-3.5" />{msg("Resume in New Terminal")}</Button>
        )}
        {onResumeInNewChat && (
          <Button
            size="xs"
            variant="secondary"
            className={detailButton}
            disabled={busy || !row.hasMessages}
            onClick={onResumeInNewChat}
          >
            <MessageSquarePlus className="size-3.5" />{msg("Resume in New Chat")}</Button>
        )}
        {providers.length > 0 && (
          <Menu.DropdownMenu open={handoffOpen} onOpenChange={setHandoffOpen}>
            <Menu.DropdownMenuTrigger asChild>
              <Button
                size="xs"
                variant="secondary"
                className={detailButton}
                disabled={busy || missing || !row.hasMessages}
              >
                <MessageSquarePlus className="size-3.5" />{msg("Hand off to agent")}</Button>
            </Menu.DropdownMenuTrigger>
            {handoffOpen && (
              <Menu.DropdownMenuContent align="start">
                {providers.map((p) => (
                  <Menu.DropdownMenuItem key={p.id} onSelect={() => onHandoff(p.id)}>
                    {p.name}
                  </Menu.DropdownMenuItem>
                ))}
              </Menu.DropdownMenuContent>
            )}
          </Menu.DropdownMenu>
        )}
        {row.hasMessages && (
          <Button
            size="xs"
            variant="ghost"
            className={detailButton + " text-muted-foreground"}
            onClick={onOpenLog}
          >
            <FileJson className="size-3.5" />{msg("View Log")}</Button>
        )}
      </div>
      <div className="min-w-0 space-y-3 p-3">
        {row.hasMessages ? (
          <>
            <section className="space-y-1.5">
              <div className={sectionLabel}>
                <TextCursorInput className="size-3 text-muted-foreground/80" />
                <span>{msg("First prompt")}</span>
              </div>
              <div className="rounded-md border border-border/70 bg-foreground/[0.04] px-2.5 py-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">{msg("You")}</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    className="h-6 shrink-0 gap-1 px-1.5 text-[10px] text-muted-foreground"
                    disabled={!firstPrompt}
                    aria-label={msg("Copy first prompt")}
                    onClick={() => {
                      copy(firstPrompt, msg("First prompt"));
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                    {copied ? msg("Copied") : msg("Copy")}
                  </Button>
                </div>
                <p className="scrollbar-sleek max-h-48 select-text overflow-y-auto whitespace-pre-wrap text-[12px] leading-[1.35] text-foreground/90 [overflow-wrap:anywhere]">
                  {firstPrompt || (preview.isLoading ? msg("Loading first prompt…") : msg("No first prompt available"))}
                </p>
              </div>
            </section>
            <section className="space-y-1.5">
              <div className={sectionLabel}>
                <MessageSquare className="size-3 text-muted-foreground/80" />
                <span>{msg("Latest turns")}</span>
              </div>
              {turns.length ? (
                <div className="space-y-1.5">
                  {turns.map((message, index) => (
                    <div
                      key={index}
                      className={
                        message.role.toLowerCase() === "user"
                          ? "rounded-md border border-border/70 bg-foreground/[0.04] px-2.5 py-2"
                          : "rounded-md border border-sidebar-border/70 bg-sidebar-accent/25 px-2.5 py-2"
                      }
                    >
                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                        {roleLabel(message.role)}
                      </div>
                      <p className="line-clamp-4 select-text text-[12px] leading-[1.35] text-foreground/90 [overflow-wrap:anywhere]">
                        {message.text}
                      </p>
                    </div>
                  ))}
                </div>
              ) : preview.error ? (
                <p role="alert" className="text-[11px] text-destructive [overflow-wrap:anywhere]">
                  {preview.error.message}
                </p>
              ) : (
                <div className="rounded-md border border-dashed border-sidebar-border/80 px-2.5 py-2 text-[11px] leading-4 text-muted-foreground">
                  {preview.isLoading ? msg("Loading…") : msg("No conversation preview available")}
                </div>
              )}
            </section>
          </>
        ) : (
          <div className="rounded-md border border-dashed border-sidebar-border/80 px-2.5 py-2 text-[11px] leading-4 text-muted-foreground">{msg("No conversation preview available")}</div>
        )}
        {worktreeLine && (
          <section className="space-y-1.5">
            <div className={sectionLabel}>
              {folderWorkspace ? (
                <Folder className="size-3 text-muted-foreground/80" />
              ) : (
                <FolderGit2 className="size-3 text-muted-foreground/80" />
              )}
              <span>{folderWorkspace ? msg("Folder") : msg("Worktree")}</span>
            </div>
            <div className="grid min-w-0 gap-1 text-[11px] leading-4">
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                {statusBadge && (
                  <>
                    <span className="shrink-0 text-[10px] font-medium uppercase tracking-[0.04em] text-muted-foreground">
                      {statusBadge}
                    </span>
                    <span className="shrink-0 text-muted-foreground/45">·</span>
                  </>
                )}
                <span className="min-w-0 text-[12px] font-medium leading-4 text-foreground">{worktreeName}</span>
              </div>
              <Hint label={row.folder}>
                <div className="min-w-0 truncate font-mono text-[11px] leading-4 text-muted-foreground">
                  {row.folder.replace(/^\/Users\/[^/]+/, "~")}
                </div>
              </Hint>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

export const SessionHistoryRow = memo(function SessionHistoryRow({
  ws,
  row,
  scope,
  expanded,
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
  const detailsId = useId();
  const [reading, setReading] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [handoffOpen, setHandoffOpen] = useState(false);
  const raw = row.kind === "agent" ? row.session : undefined;
  const id = row.kind === "chat" ? row.id : row.session.id;
  const model = raw ? raw.model : row.meta;
  const missing = row.kind === "chat" && !row.workspaceId;
  const canResume = !missing && (!raw || Boolean(raw.messages || raw.chatId));
  const latest = splitLatest(row.latestMessage || row.preview);
  const folderWorkspace = workspace?.kind === "folder";
  const resumeLabel = folderWorkspace ? msg("Resume in Folder") : msg("Resume in Worktree");
  const showWorktree = status !== "missing" || Boolean(row.folder);
  const worktreeLine = showWorktree && !(scope === "workspace" && status === "current");
  const statusBadge =
    status === "current"
      ? folderWorkspace
        ? msg("Current folder")
        : msg("Current worktree")
      : status === "archived"
        ? folderWorkspace
          ? msg("Archived folder")
          : msg("Archived worktree")
        : status === "missing"
          ? msg("No worktree")
          : "";
  const worktreeName = workspace?.branch || workspace?.displayName || row.folder.split(/[\\/]/).filter(Boolean).at(-1) || row.folder;
  const resume = () => (canResume ? onOpen() : undefined);
  const handoffMenu = (trigger: ReactNode) =>
    providers.length > 0 ? (
      <Menu.DropdownMenu open={handoffOpen} onOpenChange={setHandoffOpen}>
        <Menu.DropdownMenuTrigger asChild>{trigger}</Menu.DropdownMenuTrigger>
        {handoffOpen && (
          <Menu.DropdownMenuContent align="start">
            {providers.map((p) => (
              <Menu.DropdownMenuItem key={p.id} onSelect={() => onHandoff(p.id)}>
                {p.name}
              </Menu.DropdownMenuItem>
            ))}
          </Menu.DropdownMenuContent>
        )}
      </Menu.DropdownMenu>
    ) : null;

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
            <LocateFixed className="size-3.5" />{msg("Jump to Original Pane")}</Item>
        )}
        {status !== "current" && (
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
            <MessagesSquare className="size-3.5" />{msg("Resume in New Chat")}</Item>
        )}
        {onResumeInTerminal && (
          <Item disabled={busy} onSelect={onResumeInTerminal}>
            <SquareTerminal className="size-3.5" />{msg("Resume in New Terminal")}</Item>
        )}
        {command && (
          <Item onSelect={() => copy(command, msg("Resume command"))}>
            <Copy className="size-3.5" />{msg("Copy Resume Command")}</Item>
        )}
        {providers.length > 0 && (
          <>
            <Separator />
            <Sub>
              <Trigger disabled={busy || missing || !row.hasMessages}>
                <MessageSquarePlus className="size-3.5" />{msg("Hand off to agent")}</Trigger>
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
          <FileJson className="size-3.5" />{msg("Open Log")}</Item>
        <Separator />
        <Item onSelect={() => copy(id, msg("Session ID"))}>
          <Copy className="size-3.5" />{msg("Copy Session ID")}</Item>
        {raw?.path && (
          <Item onSelect={() => copy(raw.path, msg("Log path"))}>
            <Copy className="size-3.5" />{msg("Copy Log Path")}</Item>
        )}
        {onDelete && (
          <>
            <Separator />
            <Item variant="destructive" onSelect={onDelete}>
              <Trash2 className="size-3.5" />{msg("Delete")}</Item>
          </>
        )}
      </>
    );
  }

  return (
    <Context.ContextMenu onOpenChange={setContextOpen}>
      <Context.ContextMenuTrigger asChild>
        <div
          className={
            "group/session-row flex w-full min-w-0 cursor-pointer flex-col border-b border-sidebar-border px-3 py-2 text-left transition-colors hover:bg-sidebar-accent/55" +
            (expanded ? "" : " min-h-[98px]")
          }
          data-selected={expanded}
          onClick={(e) => {
            if (
              e.target instanceof Element &&
              e.currentTarget.contains(e.target) &&
              !e.target.closest("button,[data-session-details],[role=menu]")
            )
              onToggle();
          }}
        >
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1">
            <div
              role="button"
              tabIndex={0}
              aria-label={row.title}
              aria-controls={detailsId}
              aria-expanded={expanded}
              className={
                "min-w-0 text-[13px] font-medium leading-5 text-foreground outline-none " +
                (expanded ? "line-clamp-2 [overflow-wrap:anywhere]" : "line-clamp-1 break-all")
              }
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onToggle();
                }
              }}
            >
              {row.title}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <div className={hoverGroup}>
                {originalPane && onJumpToPane && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={msg("Open original ") + row.title}
                    onClick={onJumpToPane}
                  >
                    <LocateFixed className="size-3.5" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={resumeLabel + ": " + row.title}
                  disabled={busy || !canResume}
                  onClick={resume}
                >
                  <Play className="size-3.5" />
                </Button>
                {handoffMenu(
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={msg("Hand off ") + row.title + msg(" to agent")}
                    disabled={busy || missing || !row.hasMessages}
                  >
                    <MessageSquarePlus className="size-3.5" />
                  </Button>,
                )}
              </div>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={agentLabel + msg(" session details")}
                aria-controls={detailsId}
                aria-expanded={expanded}
                onClick={onToggle}
              >
                <ChevronDown className={"size-3.5 transition-transform" + (expanded ? " rotate-180" : "")} />
              </Button>
              <Menu.DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
                <Menu.DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label={msg("Actions for ") + row.title}>
                    <MoreHorizontal className="size-3.5" />
                  </Button>
                </Menu.DropdownMenuTrigger>
                {moreOpen && <Menu.DropdownMenuContent align="end">{actions(false)}</Menu.DropdownMenuContent>}
              </Menu.DropdownMenu>
            </div>
          </div>
          {!expanded && (
            <div className="mt-0.5 min-w-0 line-clamp-2 text-[12px] leading-4 text-muted-foreground [overflow-wrap:anywhere]">
              {row.evidence ? (
                row.evidence
              ) : latest ? (
                <>
                  {latest.role && <span className="font-medium text-foreground/80">{latest.role}</span>}
                  <span>
                    {latest.role ? ": " : ""}
                    {latest.text}
                  </span>
                </>
              ) : (
                msg("No conversation preview available")
              )}
            </div>
          )}
          <div className="mt-1 grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-1.5 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
            <span className="flex size-4 shrink-0 items-center justify-center">
              <AgentIcon agent={row.agent} />
            </span>
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 whitespace-nowrap">{agentLabel}</span>
              {raw && <span className="shrink-0 tabular-nums">{msg("Messages: ")}{raw.messages}</span>}
              <span className="shrink-0 text-muted-foreground/55">·</span>
              <time className="shrink-0 tabular-nums" dateTime={row.when}>
                {age}
              </time>
              {model && (
                <>
                  <span className="shrink-0 text-muted-foreground/55">·</span>
                  <span className="min-w-0 flex-1 truncate">{model}</span>
                </>
              )}
            </div>
            {worktreeLine && (
              <div className="col-span-2 flex min-w-0 flex-wrap items-center gap-1.5">
                {statusBadge && (
                  <span className="shrink-0 rounded-sm border border-sidebar-border bg-sidebar-accent/45 px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground">
                    {statusBadge}
                  </span>
                )}
                <span className="inline-flex h-5 min-w-0 max-w-full items-center gap-1 rounded-md border border-border/70 bg-background px-1.5 text-[11px] font-medium text-foreground">
                  {project && <ProjectBadge project={project} className="size-3.5 rounded-[3px] text-[8px]" />}
                  <span className="min-w-0 truncate">{worktreeName}</span>
                </span>
              </div>
            )}
          </div>
          {expanded && (
            <SessionHistoryDetails
              detailsId={detailsId}
              ws={ws}
              row={row}
              raw={raw}
              id={id}
              busy={busy}
              missing={missing}
              canResume={canResume}
              resumeLabel={resumeLabel}
              resume={resume}
              onResumeInTerminal={onResumeInTerminal}
              onResumeInNewChat={onResumeInNewChat}
              providers={providers}
              onHandoff={onHandoff}
              onOpenLog={() => setReading(true)}
              worktreeLine={worktreeLine}
              folderWorkspace={folderWorkspace}
              statusBadge={statusBadge}
              worktreeName={worktreeName}
              copy={copy}
            />
          )}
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

function roleLabel(value: string) {
  const role = value.toLowerCase();
  if (role === "user" || role === "you") return msg("You");
  if (role === "assistant" || role === "agent") return msg("Agent");
  if (role === "tool") return msg("Tool");
  if (role === "system") return msg("System");
  return msg("Session");
}

function splitLatest(value?: string) {
  if (!value) return undefined;
  const match = value.match(/^(user|assistant|tool|system|you|agent)\s*:\s*/i);
  return match ? { role: roleLabel(match[1]), text: value.slice(match[0].length) } : { role: "", text: value };
}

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
