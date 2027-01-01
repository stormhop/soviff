import { remoteFetch, deadline } from "/secure.js";
import type {
  ItemKind,
  ItemStatus,
  ThreadStatus,
} from "../entities/session/model/generated";
import { msg } from "../shared/i18n/use-translate";

export type Chat = {
  owner?: string;
  location?: string;
  repository?: string;
  id: string;
  workspace: string;
  title: string;
  branch: string;
  provider: string;
  status: ThreadStatus;
  updated: string;
  mode: string;
  approval?: string;
};
export type Folder = {
  id: string;
  name: string;
  task: boolean;
  space?: string;
};
export type Project = {
  projects?: Folder[];
  terminals?: { key: string; title: string; workspace: string }[];
  attachments?: boolean;
  github?: boolean;
  gitlab?: boolean;
  jira?: boolean;
  terminal?: { key: string; title: string; workspace: string };
  input?: boolean;
  files: boolean;
  edit: boolean;
  git: boolean;
  session: string;
  control: boolean;
  approve: boolean;
  id: string;
  name: string;
  chats: Chat[];
};
export type Entry = {
  id: string;
  kind: ItemKind;
  text: string;
  status: ItemStatus;
  detail?: string;
  files?: { path: string; added: number; deleted: number }[];
};
export type Page = { items: Entry[]; more: boolean };
export type Snapshot = Page & {
  turn: string;
  mode: string;
  model: string;
  effort: string;
  queued: number;
  status: ThreadStatus;
  approvals: { id: string; kind: string }[];
};

const draftKey = "soviff.drafts";

function savedDrafts(): [string, string][] {
  try {
    return JSON.parse(sessionStorage.getItem(draftKey) || "[]");
  } catch {
    return [];
  }
}

const draftText = new Map(savedDrafts());
export const drafts = {
  get: (id: string) => draftText.get(id),
  set(id: string, text: string) {
    if (text) draftText.set(id, text);
    else draftText.delete(id);
    try {
      sessionStorage.setItem(draftKey, JSON.stringify([...draftText]));
    } catch {}
  },
};

export function describe(status: ThreadStatus) {
  switch (status) {
    case "starting":
    case "running":
      return msg("Running");
    case "waiting_approval":
    case "paused":
      return msg("Needs attention");
    case "completed":
      return msg("Completed");
    case "stopped":
      return msg("Stopped");
    case "failed":
      return msg("Failed");
    default:
      return msg("Idle");
  }
}

export function title(chat: Chat) {
  return chat.title || msg("New chat");
}

export type Saved = {
  project: Project;
  agents: { id: string; name: string }[];
  time: number;
};

export async function post<T>(route: string, body: unknown): Promise<T> {
  const response = await remoteFetch("/v1/" + route, {
    method: "POST",
    headers: { "X-Soviff-Remote": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
    signal: deadline(12000),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

export async function read<T>(
  route: string,
  params: Record<string, string>,
  signal: AbortSignal,
): Promise<T> {
  const response = await remoteFetch(
    "/v1/" + route + "?" + new URLSearchParams(params),
    {
      headers: { "X-Soviff-Remote": "1" },
      cache: "no-store",
      redirect: "error",
      signal: deadline(12000, signal),
    },
  );
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
