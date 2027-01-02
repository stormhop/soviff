import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { memo, type KeyboardEvent } from "react";
import { BellOff, Moon, Pin, X } from "lucide-react";
import { Hint } from "../../../shared/ui/Hint";
import { useReviewCardRef } from "../../../pages/tasks/visible";
import type { Provider } from "../../../entities/provider/model/types";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import type { Thread } from "../../../entities/session/model/types";
import { agentState, AgentStateDot } from "../../../shared/ui/agent-state-dot";
import { AgentIcon, SessionAgentIcon } from "../../../shared/ui/agent-icon";
import { sidebarState, SidebarStatus } from "./SidebarStatus";
import { closeSidebarChat, openWorkspace, reportError } from "./WorkspaceMenu";
import { chatStatus } from "../../../entities/session/model/chat-status";

export const ChatRow = memo(function ChatRow({
  thread,
  provider,
  profile,
  age,
  cacheMinutes,
  current,
  permissionVisible,
  worker,
  compact,
  branch,
  workspaceEmoji,
  pinned,
  muted,
  sleeping,
  onKeyDown,
}: {
  thread: Thread;
  provider: string;
  profile?: Provider;
  age: string;
  cacheMinutes: number;
  current: boolean;
  permissionVisible?: boolean;
  worker: boolean;
  compact?: boolean;
  branch?: string;
  workspaceEmoji?: string;
  pinned?: boolean;
  muted?: boolean;
  sleeping?: boolean;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
}) {
  useLanguage();
  const observe = useReviewCardRef(compact && !sleeping ? thread.workspaceId : undefined);
  const title = chatDisplayTitle(thread.title);
  const agent = profile?.name.toLowerCase().includes("antigravity") ? "antigravity" : provider;
  const state = permissionVisible && thread.status === "waiting_approval" ? "idle" : sidebarState(chatStatus(thread), thread.unread);
  const cacheLabel = cacheMinutes > 0 ? cacheMinutes + msg(" minutes of prompt cache remaining") : "";
  const status = state === "unread" || (compact && state !== "idle")
    ? <SidebarStatus state={state} />
    : (!compact || agentState(thread.status) === "done") && <AgentStateDot status={chatStatus(thread)} />;
  const close = () => void closeSidebarChat(thread).catch(reportError);
  const details = [profile?.name || provider, thread.model, branch, thread.issue?.key, worker && msg("worker"), cacheLabel, age,
    muted && msg("Notifications muted"), sleeping && msg("Sleeping"), pinned && msg("All chats in this workspace are pinned at the top of the project.")]
    .filter(Boolean).join(" · ");
  return (
    <div ref={observe} className="ws-chat-row" data-compact={compact || undefined} data-current={current || undefined}>
      <Hint label={details || title}>
        <button
          type="button"
          className="ws-chat"
          data-sidebar-chat={thread.id}
          aria-current={current || undefined}
          aria-description={details || undefined}
          onClick={() => openWorkspace(thread.workspaceId!, thread.id)}
          onKeyDown={onKeyDown}
          onAuxClick={(event) => {
            if (event.button === 1) close();
          }}
        >
          <span className="ws-chat-line">
            {compact ? (
              <AgentIcon agent={agent} className="size-3.5 shrink-0" />
            ) : (
              <SessionAgentIcon agent={agent} />
            )}
            {workspaceEmoji && <span aria-hidden="true" className="shrink-0 text-ui">{workspaceEmoji}</span>}
            <span className="ws-chat-title">{title}</span>
            {thread.issue && <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{thread.issue.key}</span>}
            {muted && <BellOff size={12} aria-label={msg("Notifications muted")} />}
            {sleeping && <Moon size={11} aria-label={msg("Sleeping")} />}
            {pinned && <Pin size={11} aria-label={msg("Pinned")} />}
            {worker && <small>{msg("worker")}</small>}
            <span className="ws-chat-trailing">{status}</span>
          </span>
        </button>
      </Hint>
      <Hint label={msg("Close session")}>
        <button type="button" className="ws-chat-close" aria-label={msg("Close session {{title}}", { title })}
          onPointerDown={(e) => e.stopPropagation()} onClick={close}>
          <X size={12} />
        </button>
      </Hint>
    </div>
  );
});
