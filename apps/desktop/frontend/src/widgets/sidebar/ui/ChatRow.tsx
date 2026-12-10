import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { memo } from "react";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import type { Thread } from "../../../entities/session/model/types";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { sidebarState, SidebarStatus } from "./SidebarStatus";
import { openWorkspace } from "./WorkspaceMenu";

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
  worker,
}: {
  thread: Thread;
  provider: string;
  agentName?: string;
  age: string;
  cacheMinutes: number;
  current: boolean;
  worker: boolean;
}) {
  useLanguage();
  return (
    <button
      type="button"
      data-sidebar-chat={thread.id}
      className={
        "ws-chat flex h-6 w-full min-w-0 items-center gap-1.5 rounded-md px-1 text-xs leading-none text-muted-foreground hover:bg-worktree-sidebar-accent/55" +
        (current ? " bg-worktree-sidebar-accent" : "")
      }
      aria-current={current || undefined}
      onClick={() => openWorkspace(thread.workspaceId!, thread.id)}
    >
      <SidebarStatus state={sidebarState(thread.status, thread.unread)} />
      <AgentIcon agent={agentName?.toLowerCase().includes("antigravity") ? "antigravity" : provider} className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate text-left">
        {chatDisplayTitle(thread.title, agentName, provider)}
      </span>
      {worker && <small>{msg("worker")}</small>}
      <span className="max-w-1/3 truncate font-mono text-2xs">
        {shortModel(thread.model)}
      </span>
      {cacheMinutes>0 && <span className="shrink-0 text-2xs tabular-nums" aria-label={cacheMinutes+msg(" minutes of prompt cache remaining")}>{cacheMinutes}{msg("m cache")}</span>}
      <time className="shrink-0 text-2xs" dateTime={thread.updatedAt}>{age}</time>
    </button>
  );
});
