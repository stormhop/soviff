import { msg } from "../../shared/i18n/use-translate";
import { agentKind, type Provider } from "../../entities/provider/model/types";
import type {
  Project,
  Workspace,
} from "../../entities/workspace/model/generated-workspace";
import type { View } from "./SessionViewOptions";

export type AgentSession = {
  id: string;
  agent: "codex" | "claude" | "antigravity";
  path: string;
  cwd: string;
  branch?: string;
  model?: string;
  title: string;
  preview: string;
  latestMessage?: string;
  evidence?: string;
  messages: number;
  createdAt: string;
  updatedAt: string;
  chatId?: string;
  workspaceId?: string;
};
export type ChatHit = {
  archived?: boolean;
  open: boolean;
  id: string;
  title: string;
  provider: string;
  model: string;
  updatedAt: string;
  workspaceId: string;
  createdAt: string;
  folder: string;
  hasMessages: boolean;
  preview: string;
  latestMessage?: string;
  evidence?: string;
  relevance?: number;
};
type Metadata = {
  key: string;
  title: string;
  agent: string;
  when: string;
  meta: string;
  folder: string;
  projectId: string;
  created: number;
  updated: number;
  preview: string;
  latestMessage?: string;
  evidence?: string;
  hasMessages: boolean;
  relevance: number;
};
export type Row = Metadata &
  (
    | {
        kind: "chat";
        archived?: boolean;
        disk?: AgentSession;
        open: boolean;
        id: string;
        workspaceId: string;
      }
    | {
        kind: "agent";
        session: AgentSession;
      }
  );

type Group = {
  kind: "group";
  key: string;
  label: string;
  count: number;
  workspace?: Workspace;
  first: Row;
};

export function mergeSessions(
  chats: ChatHit[],
  sessions: AgentSession[],
  providers: Provider[],
  defaultProvider: string,
  workspaces: Record<string, Pick<Workspace, "projectId">>,
  query: string,
) {
  const kinds = new Map(providers.map((p) => [p.id, agentKind(p)]));
  const search = query.toLowerCase();
  const linked = new Map<string, AgentSession>();
  for (const session of sessions) {
    if (session.chatId && !linked.has(session.chatId))
      linked.set(session.chatId, session);
  }
  const chatIds = new Set(chats.map((c) => c.id));
  const out: Row[] = chats.map((c) => ({
    key: "chat:" + c.id,
    kind: "chat",
    open: c.open,
    archived: c.archived,
    disk: linked.get(c.id),
    id: c.id,
    workspaceId: c.workspaceId,
    folder: c.folder,
    projectId: workspaces[c.workspaceId]?.projectId || "",
    created: Date.parse(c.createdAt),
    updated: Date.parse(c.updatedAt),
    preview: c.preview,
    latestMessage: c.latestMessage,
    evidence: c.evidence,
    hasMessages: c.hasMessages,
    relevance: c.relevance ?? 0,
    title: c.title || msg("Untitled chat"),
    agent:
      kinds.get(c.provider || defaultProvider) ??
      (c.provider || defaultProvider),
    when: c.updatedAt,
    meta: c.model,
  }));
  for (const s of sessions) {
    if (s.chatId && chatIds.has(s.chatId) && linked.get(s.chatId) === s)
      continue;
    out.push({
      key: "agent:" + s.path,
      kind: "agent",
      session: s,
      folder: s.cwd,
      projectId: s.workspaceId
        ? workspaces[s.workspaceId]?.projectId || ""
        : "",
      created: Date.parse(s.createdAt),
      updated: Date.parse(s.updatedAt),
      preview: s.preview,
      latestMessage: s.latestMessage,
      evidence: s.evidence,
      hasMessages: s.messages > 0,
      relevance:
        s.title.toLowerCase() === search
          ? 3
          : s.title.toLowerCase().includes(search)
            ? 2
            : 0,
      title: s.title || msg("Untitled session"),
      agent: s.agent,
      when: s.updatedAt,
      meta: s.model || "",
    });
  }

  return out;
}

export function groupSessions(
  filtered: Row[],
  view: View,
  projects: Record<string, Project>,
  workspaces: Record<string, Workspace>,
  agentChoices: { id: string; label: string }[],
  collapsed: Set<string>,
  query: string,
): (Row | Group)[] {
  if (query) return filtered;
  const visible = view.depth ? filtered.slice(0, view.depth) : filtered;
  if (view.group === "none") return visible;
  const groups = new Map<
    string,
    { label: string; items: Row[]; workspace?: Workspace }
  >();
  for (const row of visible) {
    const project = projects[row.projectId];
    const pathName =
      row.folder.split(/[\\/]/).filter(Boolean).at(-1) || row.folder;
    const owner =
      workspaces[
        row.kind === "chat" ? row.workspaceId : row.session.workspaceId || ""
      ];
    const label =
      view.group === "agent"
        ? agentChoices.find((c) => c.id === row.agent)?.label || row.agent
        : view.group === "folder"
          ? row.folder
          : view.group === "project"
            ? project?.displayName || pathName
            : !owner || owner.kind === "folder"
              ? project?.displayName || pathName
              : [
                  project?.displayName,
                  (owner?.isMain && owner.branch) ||
                    owner?.displayName ||
                    pathName,
                ]
                  .filter(Boolean)
                  .join(" › ");
    const key =
      view.group +
      ":" +
      (view.group === "agent"
        ? row.agent
        : view.group === "folder"
          ? row.folder
          : view.group === "project"
            ? project?.id || row.folder
            : owner?.id || row.folder);
    const group = groups.get(key) ?? {
      label,
      items: [],
      workspace: view.group === "workspace" ? owner : undefined,
    };
    group.items.push(row);
    groups.set(key, group);
  }
  const result: (Row | Group)[] = [];
  for (const [key, { label, items, workspace }] of groups) {
    result.push({
      kind: "group",
      key,
      label: label || msg("Unknown folder"),
      count: items.length,
      workspace,
      first: items[0],
    });
    if (!collapsed.has(key)) for (const item of items) result.push(item);
  }

  return result;
}
