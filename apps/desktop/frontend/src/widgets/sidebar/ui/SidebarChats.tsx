import { useMemo, useState } from "react";
import { Search, Square, X } from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { chatDisplayTitle } from "../../../entities/provider/model/types";
import type { Thread } from "../../../entities/session/model/types";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { reportError, type Activity } from "../../../shared/api/activity";
import { api } from "../../../shared/api/client";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import { msg } from "../../../shared/i18n/use-translate";
import { relativeTime } from "../../../shared/lib/relative-time";
import { groupChats } from "../model/chat-groups";
import { SidebarPermissions } from "./SidebarPermission";
import { sidebarState, SidebarStatus } from "./SidebarStatus";
import { openWorkspace } from "./WorkspaceMenu";

const pageSize = 50;

async function stopChat(thread: Thread) {
  const confirmed = await confirmAction({
    title: msg("Stop this agent?"),
    description: msg("Stop the current turn in “{{title}}”? The session will stay in your history.", {
      title: chatDisplayTitle(thread.title),
    }),
    confirmLabel: msg("Stop"),
    destructive: true,
  });
  if (confirmed) await api("thread/interrupt", { id: thread.id }).catch(reportError);
}

export function SidebarChats({ threads, now, workerIds, permissions, current }: {
  threads: Record<string, Thread>;
  now: number;
  workerIds: ReadonlySet<string>;
  permissions: ReadonlyMap<string, Activity[]>;
  current: string;
}) {
  const workspaces = useWorkspacesStore((s) => s.byId);
  const projects = useProjectsStore((s) => s.byId);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const groups = useMemo(
    () => groupChats(Object.values(threads), workspaces, projects, workerIds, query),
    [threads, workspaces, projects, workerIds, query],
  );
  return (
    <>
      <header className="ws-heading">
        <h2 className="ws-heading-title">{msg("Chats")}</h2>
      </header>
      <div className="ws-filter-summary ws-list-search ws-panel-search">
        <Search size={13} />
        <input
          aria-label={msg("Search chats")}
          placeholder={msg("Search chats")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !query) return;
            event.stopPropagation();
            setQuery("");
          }}
        />
        {query && (
          <button type="button" aria-label={msg("Clear search")} onClick={() => setQuery("")}>
            <X size={13} />
          </button>
        )}
      </div>
      <div className="ws-panel-list scrollbar-sleek">
        {groups.length === 0 && <p className="ws-empty">{msg(query ? "No matching chats" : "No chats yet")}</p>}
        {groups.map((group) => {
          const shown = group.id === "recent" ? group.threads.slice(0, limit) : group.threads;
          return (
            <section key={group.id} aria-label={msg(group.label)}>
              <h3>{msg(group.label)}<span>{group.threads.length}</span></h3>
              {shown.map((thread) => {
                const workspace = workspaces[thread.workspaceId!];
                const project = projects[workspace.projectId];
                const state = sidebarState(thread.status, thread.unread);
                return (
                  <div
                    key={thread.id}
                    className="ws-panel-chat"
                    data-panel-chat={thread.id}
                    data-stoppable={state === "working" || undefined}
                    aria-current={thread.id === current || undefined}
                  >
                    <button
                      type="button"
                      className="ws-panel-chat-open"
                      onClick={() => openWorkspace(workspace.id, thread.id)}
                    >
                    <ProjectBadge project={project} compact sidebar className="ws-project-badge" />
                    <span className="ws-panel-chat-text">
                      <span>{chatDisplayTitle(thread.title)}</span>
                      <small>{[project.displayName, workspace.branch].filter(Boolean).join(" / ")}</small>
                    </span>
                    {state !== "idle" && <SidebarStatus state={state} />}
                    <time dateTime={thread.updatedAt}>{relativeTime(thread.updatedAt, now)}</time>
                    </button>
                    {state === "working" && (
                      <button
                        type="button"
                        className="ws-panel-chat-stop"
                        aria-label={msg("Stop the agent")}
                        onClick={() => void stopChat(thread)}
                      >
                        <Square size={10} fill="currentColor" />
                      </button>
                    )}
                    <SidebarPermissions
                      items={permissions.get(workspace.id)?.filter((item) => item.threadId === thread.id)}
                      agentName={() => undefined}
                    />
                  </div>
                );
              })}
              {shown.length < group.threads.length && (
                <button type="button" className="ws-panel-more" onClick={() => setLimit(limit + pageSize)}>
                  {msg("Show more")}
                </button>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
