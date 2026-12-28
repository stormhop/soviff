import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { memo, type KeyboardEvent } from "react";
import { BellOff, Moon, Pin, X } from "lucide-react";
import { Hint } from "../../../shared/ui/Hint";
import { useReviewCardRef } from "../../../pages/tasks/visible";
import { modelControls, useProviderModelsQuery } from "../../../shared/api/query-client";
import { useSessionDraftRoute } from "../../../entities/session/model/threads-store";
import { chatDisplayTitle, isAntigravity, type Provider } from "../../../entities/provider/model/types";
import type { Thread } from "../../../entities/session/model/types";
import { AgentStateDot, agentState } from "../../../shared/ui/agent-state-dot";
import { AgentIcon, SessionAgentIcon } from "../../../shared/ui/agent-icon";
import { sidebarState, SidebarStatus } from "./SidebarStatus";
import { closeSidebarChat, openWorkspace, reportError } from "./WorkspaceMenu";
import { chatStatus } from "../../../entities/session/model/chat-status";

function shortModel(model: string) {
  if (!model || model.startsWith("fake-")) return "";
  const name = model.split("/").at(-1) || model;
  return (
    name.match(/(?:^|-)(opus|sonnet|haiku)(?:-|$)/i)?.[1].toLowerCase() ??
    name.replace(/-\d{4}-\d{2}-\d{2}$/, "")
  );
}

function ChatModel({ thread, profile }: { thread: Thread; profile?: Provider }) {
  const route = useSessionDraftRoute(thread.repo, thread.id);
  const draftModel = route?.provider === (thread.provider || profile?.id) ? route?.model : undefined;
  const antigravity = profile && isAntigravity(profile);
  const { data: catalog } = useProviderModelsQuery(
    profile ?? null,
    false,
    thread.workspacePath || thread.worktree || thread.repo,
    antigravity ? thread.id : undefined,
  );
  const { model } = modelControls(profile, catalog, draftModel ?? thread.model);
  const fullName = catalog?.modelOptions?.[model]?.displayName || model;
  const label = shortModel(antigravity ? fullName : model);
  return (
    <span className="ws-chat-model">
      {label && (
        <Hint label={fullName}>
          <span className="truncate" aria-label={fullName}>{label}</span>
        </Hint>
      )}
    </span>
  );
}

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
  const status = state !== "idle" && <SidebarStatus state={state} />;
  const cache = cacheLabel && <span className="ws-chat-cache" aria-label={cacheLabel}>{cacheMinutes}{msg("m cache")}</span>;
  const close = () => void closeSidebarChat(thread).catch(reportError);
  const details = [profile?.name || provider, shortModel(thread.model), branch, worker && msg("worker"), cacheLabel, age]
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
            <SessionAgentIcon agent={agent} status={chatStatus(thread)} />
          )}
          {workspaceEmoji && <span aria-hidden="true" className="shrink-0 text-ui">{workspaceEmoji}</span>}
          <span className="ws-chat-title">{title}</span>
          {thread.issue && <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{thread.issue.key}</span>}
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
          {compact ? (
            <>
              {cache}
              <ChatModel thread={thread} profile={profile} />
              <time className="ws-chat-age" dateTime={thread.updatedAt}>{age}</time>
            </>
          ) : (
            <span className="ws-chat-trailing">
              {state === "unread" ? status : cache || <time dateTime={thread.updatedAt}>{age}</time>}
            </span>
          )}
        </span>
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
