import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { memo, type KeyboardEvent } from "react";
import { BellOff, GitBranch, Moon, Pin, X } from "lucide-react";
import { Hint } from "../../../shared/ui/Hint";
import { useReviewCardRef } from "../../../pages/tasks/visible";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import type { Thread } from "../../../entities/session/model/types";
import { AgentStateDot, agentState } from "../../../shared/ui/agent-state-dot";
import { AgentIcon, SessionAgentIcon } from "../../../shared/ui/agent-icon";
import { sidebarState, SidebarStatus } from "./SidebarStatus";
import { closeSidebarChat, openWorkspace, reportError } from "./WorkspaceMenu";

function shortModel(model: string) {
  if (!model || model.startsWith("fake-")) return "";
  const name = model.split("/").at(-1) || model;
  return (
    name.match(/(?:^|-)(opus|sonnet|haiku)(?:-|$)/i)?.[1].toLowerCase() ??
    name.replace(/-\d{4}-\d{2}-\d{2}$/, "")
  );
}

export const ChatRow = memo(function ChatRow({
  thread,
  provider,
  agentName,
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
  agentName?: string;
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
  const agent = agentName?.toLowerCase().includes("antigravity") ? "antigravity" : provider;
  const state = permissionVisible && thread.status === "waiting_approval" ? "idle" : sidebarState(thread.status, thread.unread);
  const cacheLabel = cacheMinutes > 0 ? cacheMinutes + msg(" minutes of prompt cache remaining") : "";
  const status = state !== "idle" && <SidebarStatus state={state} />;
  const cache = cacheLabel && <span className="ws-chat-cache" aria-label={cacheLabel}>{cacheMinutes}{msg("m cache")}</span>;
  const close = () => void closeSidebarChat(thread).catch(reportError);
  const details = [agentName || provider, shortModel(thread.model), branch, worker && msg("worker"), cacheLabel, age]
    .filter(Boolean).join(" · ");
  return (
    <div ref={observe} className="ws-chat-row" data-compact={compact || undefined} data-current={current || undefined}>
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
            <>
              <span className="ws-chat-status">
                {status || (agentState(thread.status) === "done" && <AgentStateDot status={thread.status} size="md" />)}
              </span>
              <AgentIcon agent={agent} className="size-3.5 shrink-0" />
            </>
          ) : (
            <SessionAgentIcon agent={agent} status={thread.status} />
          )}
          {workspaceEmoji && <span aria-hidden="true" className="shrink-0 text-ui">{workspaceEmoji}</span>}
          <span className="ws-chat-title">{title}</span>
          {thread.unread && state !== "unread" && <SidebarStatus state="unread" />}
          {muted && <BellOff size={12} aria-label={msg("Notifications muted")} />}
          {sleeping && <Moon size={11} aria-label={msg("Sleeping")} />}
          {pinned && (
            <Hint label={msg("All chats in this workspace are pinned at the top of the project.")}>
              <Pin size={11} aria-label={msg("Pinned")} />
            </Hint>
          )}
          {worker && <small>{msg("worker")}</small>}
          {!compact && <span className="max-w-1/3 truncate font-mono text-2xs">{shortModel(thread.model)}</span>}
          {compact ? cache : (
            <span className="ws-chat-trailing">
              {state === "unread" ? status : cache || <time dateTime={thread.updatedAt}>{age}</time>}
            </span>
          )}
        </span>
        {branch && <span className="ws-chat-branch"><GitBranch size={10} /><span className="truncate">{branch}</span></span>}
      </button>
      <Hint label={msg("Close session")}>
        <button type="button" className="ws-chat-close" aria-label={msg("Close session {{title}}", { title })}
          onPointerDown={(e) => e.stopPropagation()} onClick={close}>
          <X size={12} />
        </button>
      </Hint>
    </div>
  );
});
