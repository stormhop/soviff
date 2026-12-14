import { msg } from "../../../shared/i18n/use-translate";
import { useWorkspaceStore } from "../../ui-layout/model/ui-layout-store";
import {
  compactAttachment,
  needsDraftContent,
  removeUnusedAttachments,
  restoreDraftAttachment,
  type DraftAttachment,
} from "./draft-storage";
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { api } from "../../../shared/api/client";
import { writeStoredSeq } from "../../../shared/api/events";
import type { ReviewContext } from "../../diff/model/review-store";
import type {
  Approval,
  TurnSettings,
  Checkpoint,
  Event,
  Item,
  ItemDeltaEventData,
  QueuedMessage,
  Thread,
  ThreadListResponse,
  ThreadSnapshot,
  ThreadStatusEventData,
  Turn,
  Usage,
} from "./types";

export type ChatReply = { id?: string; author: "user" | "agent"; text: string; agentLabel?: string };

export type SessionDraft = {
  prompt: string;
  attachment: ReviewContext | null;
  attachments?: DraftAttachment[];
  settings?: TurnSettings;
  isolated?: boolean;
  route?: { provider: string; model?: string };
  reply?: ChatReply;
};

const EMPTY_DRAFT: SessionDraft = { prompt: "", attachment: null };

export type ThreadsNormalizedState = {
  threadsById: Record<string, Thread>;
  threadIdsByRepo: Record<string, string[]>;
  loadedRepos: Record<string, boolean>;
  turnsById: Record<string, Turn>;
  turnIdsByThread: Record<string, string[]>;
  itemsById: Record<string, Item>;
  itemIdsByThread: Record<string, string[]>;
  approvalsById: Record<string, Approval>;
  approvalIdsByThread: Record<string, string[]>;
  queueByThread: Record<string, QueuedMessage[]>;
  checkpointsById: Record<string, Checkpoint>;
  checkpointIdsByThread: Record<string, string[]>;
  promptSuggestionByThread: Record<string, string>;
  seqByThread: Record<string, number>;
  lastSeq: number;
  needsCatchUp: Record<string, boolean>;
};

export function createInitialThreadsNormalizedState(): ThreadsNormalizedState {
  return {
    threadsById: {},
    threadIdsByRepo: {},
    loadedRepos: {},
    turnsById: {},
    turnIdsByThread: {},
    itemsById: {},
    itemIdsByThread: {},
    approvalsById: {},
    approvalIdsByThread: {},
    queueByThread: {},
    checkpointsById: {},
    checkpointIdsByThread: {},
    promptSuggestionByThread: {},
    seqByThread: {},
    lastSeq: 0,
    needsCatchUp: {},
  };
}

function sortThreadIds(ids: string[], byId: Record<string, Thread>): string[] {
  return [...ids].sort((a, b) =>
    (byId[b]?.updatedAt || "").localeCompare(byId[a]?.updatedAt || ""),
  );
}

function upsertId(list: string[] | undefined, id: string): string[] {
  if (!list) return [id];
  return list.includes(id) ? list : [...list, id];
}

export function hydrateThreadListState(
  state: ThreadsNormalizedState,
  repo: string | string[],
  res: ThreadListResponse,
): ThreadsNormalizedState {
  const threadsById = { ...state.threadsById };
  const threadIdsByRepo = { ...state.threadIdsByRepo };
  const loadedRepos = { ...state.loadedRepos };
  const repos = new Set(typeof repo === "string" ? [repo] : repo);
  const listSeq = res.seq || 0;
  for (const path of repos) {
    threadIdsByRepo[path] = [];
    loadedRepos[path] = true;
  }
  for (const existing of Object.values(state.threadsById)) {
    if (
      repos.has(existing.repo) &&
      (!existing.archived || existing.outcome) &&
      (state.seqByThread[existing.id] || 0) <= listSeq
    ) delete threadsById[existing.id];
  }
  for (const thread of res.threads || []) {
    if (typeof repo !== "string" && !repos.has(thread.repo)) continue;
    if ((state.seqByThread[thread.id] || 0) > listSeq) continue;
    if (!thread.archived || thread.outcome) threadsById[thread.id] = thread;
  }
  for (const thread of Object.values(threadsById)) {
    if (repos.has(thread.repo) && (!thread.archived || thread.outcome)) threadIdsByRepo[thread.repo].push(thread.id);
  }
  for (const path of repos) threadIdsByRepo[path] = sortThreadIds(threadIdsByRepo[path], threadsById);
  return {
    ...state,
    threadsById,
    threadIdsByRepo,
    loadedRepos,
    lastSeq: Math.max(state.lastSeq, listSeq),
  };
}

export function hydrateThreadSnapshotState(
  state: ThreadsNormalizedState,
  snap: ThreadSnapshot,
): ThreadsNormalizedState {
  const threadId = snap.thread.id;
  const existingSeq = state.seqByThread[threadId] || 0;
  const hasItems = Object.prototype.hasOwnProperty.call(
    state.itemIdsByThread,
    threadId,
  );
  if (hasItems && existingSeq > snap.seq && !state.needsCatchUp[threadId]) {
    return state;
  }

  const threadsById = { ...state.threadsById, [threadId]: snap.thread };
  const repo = snap.thread.repo;
  const prevRepoIds = state.threadIdsByRepo[repo] || [];
  const nextRepoIds =
    snap.thread.archived && !snap.thread.outcome
      ? prevRepoIds.filter((id) => id !== threadId)
      : sortThreadIds(upsertId(prevRepoIds, threadId), threadsById);

  const turnsById = { ...state.turnsById };
  const turnIds: string[] = [];
  for (const turn of snap.turns || []) {
    turnsById[turn.id] = turn;
    turnIds.push(turn.id);
  }

  const itemsById = { ...state.itemsById };
  const itemIds: string[] = [];
  for (const item of snap.items || []) {
    if (!item.preview || !itemsById[item.id] || itemsById[item.id].preview)
      itemsById[item.id] = item;
    itemIds.push(item.id);
  }

  const approvalsById = { ...state.approvalsById };
  const approvalIds: string[] = [];
  for (const app of snap.approvals || []) {
    approvalsById[app.id] = app;
    approvalIds.push(app.id);
  }

  const checkpointsById = { ...state.checkpointsById };
  const checkpointIds: string[] = [];
  for (const cp of snap.checkpoints || []) {
    checkpointsById[cp.id] = cp;
    checkpointIds.push(cp.id);
  }

  const needsCatchUp = { ...state.needsCatchUp };
  delete needsCatchUp[threadId];

  return {
    ...state,
    threadsById,
    threadIdsByRepo: { ...state.threadIdsByRepo, [repo]: nextRepoIds },
    turnsById,
    turnIdsByThread: { ...state.turnIdsByThread, [threadId]: turnIds },
    itemsById,
    itemIdsByThread: { ...state.itemIdsByThread, [threadId]: itemIds },
    approvalsById,
    approvalIdsByThread: {
      ...state.approvalIdsByThread,
      [threadId]: approvalIds,
    },
    queueByThread: { ...state.queueByThread, [threadId]: snap.queue || [] },
    checkpointsById,
    checkpointIdsByThread: {
      ...state.checkpointIdsByThread,
      [threadId]: checkpointIds,
    },
    promptSuggestionByThread: {
      ...state.promptSuggestionByThread,
      [threadId]: snap.promptSuggestion || "",
    },
    seqByThread: {
      ...state.seqByThread,
      [threadId]: Math.max(existingSeq, snap.seq || 0),
    },
    lastSeq: Math.max(state.lastSeq, snap.seq || 0),
    needsCatchUp,
  };
}

export function reduceThreadsEvent(
  state: ThreadsNormalizedState,
  ev: Event,
): ThreadsNormalizedState {
  if (ev.type === "repo.changed" || ev.type === "fs.changed" || ev.type === "diff.comments.changed") {
    return ev.seq > state.lastSeq ? { ...state, lastSeq: ev.seq } : state;
  }
  if (ev.threadId) {
    if (ev.seq > 0 && (state.seqByThread[ev.threadId] || 0) >= ev.seq) {
      return ev.seq > state.lastSeq ? { ...state, lastSeq: ev.seq } : state;
    }
  } else if (ev.seq > 0 && ev.seq <= state.lastSeq) {
    return state;
  }

  const nextLastSeq =
    ev.seq > 0 ? Math.max(state.lastSeq, ev.seq) : state.lastSeq;
  const nextSeqByThread =
    ev.threadId && ev.seq > 0
      ? {
          ...state.seqByThread,
          [ev.threadId]: Math.max(state.seqByThread[ev.threadId] || 0, ev.seq),
        }
      : state.seqByThread;

  const markCatchUp = (threadId: string, base: Record<string, boolean>) =>
    threadId ? { ...base, [threadId]: true } : base;

  const baseCatchUp = state.needsCatchUp;

  switch (ev.type) {
    case "thread.created": {
      const t = ev.data as Thread | undefined;
      if (!t?.id)
        return { ...state, lastSeq: nextLastSeq, seqByThread: nextSeqByThread };
      const threadsById = { ...state.threadsById, [t.id]: t };
      const prevIds = state.threadIdsByRepo[t.repo] || [];
      const nextIds =
        t.archived && !t.outcome
          ? prevIds.filter((id) => id !== t.id)
          : sortThreadIds(upsertId(prevIds, t.id), threadsById);
      return {
        ...state,
        threadsById,
        threadIdsByRepo: { ...state.threadIdsByRepo, [t.repo]: nextIds },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    case "thread.attention": {
      const id = ev.threadId;
      const data = ev.data as { action: string; notificationsMuted?: boolean | null };
      if (!id || !state.threadsById[id])
        return { ...state, lastSeq: nextLastSeq, seqByThread: nextSeqByThread };
      const thread = { ...state.threadsById[id] };
      if (data.action === "read" || data.action === "unread")
        thread.unread = data.action === "unread";
      else thread.notificationsMuted = data.notificationsMuted ?? undefined;
      return {
        ...state,
        threadsById: { ...state.threadsById, [id]: thread },
        lastSeq: nextLastSeq,
        seqByThread: nextSeqByThread,
      };
    }

    case "thread.updated": {
      const t = ev.data as Thread | undefined;
      if (!t?.id)
        return { ...state, lastSeq: nextLastSeq, seqByThread: nextSeqByThread };
      const threadsById = { ...state.threadsById, [t.id]: t };
      const prevIds = state.threadIdsByRepo[t.repo] || [];
      const nextIds =
        t.archived && !t.outcome
          ? prevIds.filter((id) => id !== t.id)
          : sortThreadIds(upsertId(prevIds, t.id), threadsById);
      const from = ev.turnId && state.turnsById[ev.turnId];
      const turnsById = from ? { ...state.turnsById } : state.turnsById;
      if (from) {
        for (const id of state.turnIdsByThread[t.id] || []) {
          const turn = turnsById[id];
          if (turn && turn.index >= from.index)
            turnsById[id] = { ...turn, status: "reverted" };
        }
      }
      return {
        ...state,
        turnsById,
        threadsById,
        threadIdsByRepo: { ...state.threadIdsByRepo, [t.repo]: nextIds },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    case "thread.status": {
      const data = ev.data as ThreadStatusEventData | undefined;
      const existing = ev.threadId ? state.threadsById[ev.threadId] : undefined;
      if (!existing || !data?.status) {
        return {
          ...state,
          seqByThread: nextSeqByThread,
          lastSeq: nextLastSeq,
          needsCatchUp:
            ev.threadId && !existing
              ? markCatchUp(ev.threadId, baseCatchUp)
              : baseCatchUp,
        };
      }
      const updated: Thread = {
        ...existing,
        status: data.status,
        provider: data.provider ?? existing.provider,
        model: data.model ?? existing.model,
        settings: data.settings ?? existing.settings,
        updatedAt: ev.time || existing.updatedAt,
      };
      const threadsById = { ...state.threadsById, [existing.id]: updated };
      const repoIds = state.threadIdsByRepo[existing.repo] || [];
      return {
        ...state,
        threadsById,
        threadIdsByRepo: {
          ...state.threadIdsByRepo,
          [existing.repo]: sortThreadIds(repoIds, threadsById),
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    case "thread.deleted": {
      const id = ev.threadId;
      if (!id) return { ...state, lastSeq: nextLastSeq };
      const existing = state.threadsById[id];
      const threadsById = { ...state.threadsById };
      delete threadsById[id];

      const threadIdsByRepo = { ...state.threadIdsByRepo };
      if (existing && threadIdsByRepo[existing.repo]) {
        threadIdsByRepo[existing.repo] = threadIdsByRepo[existing.repo].filter(
          (x) => x !== id,
        );
      } else {
        for (const repoKey of Object.keys(threadIdsByRepo)) {
          if (threadIdsByRepo[repoKey].includes(id)) {
            threadIdsByRepo[repoKey] = threadIdsByRepo[repoKey].filter(
              (x) => x !== id,
            );
          }
        }
      }

      const turnsById = { ...state.turnsById };
      for (const turnId of state.turnIdsByThread[id] || [])
        delete turnsById[turnId];
      const turnIdsByThread = { ...state.turnIdsByThread };
      delete turnIdsByThread[id];

      const itemsById = { ...state.itemsById };
      for (const itemId of state.itemIdsByThread[id] || [])
        delete itemsById[itemId];
      const itemIdsByThread = { ...state.itemIdsByThread };
      delete itemIdsByThread[id];

      const approvalsById = { ...state.approvalsById };
      for (const appId of state.approvalIdsByThread[id] || [])
        delete approvalsById[appId];
      const approvalIdsByThread = { ...state.approvalIdsByThread };
      delete approvalIdsByThread[id];

      const queueByThread = { ...state.queueByThread };
      delete queueByThread[id];

      const checkpointsById = { ...state.checkpointsById };
      for (const cpId of state.checkpointIdsByThread[id] || [])
        delete checkpointsById[cpId];
      const checkpointIdsByThread = { ...state.checkpointIdsByThread };
      delete checkpointIdsByThread[id];

      const seqByThread = { ...state.seqByThread };
      delete seqByThread[id];

      const needsCatchUp = { ...state.needsCatchUp };
      delete needsCatchUp[id];

      return {
        ...state,
        threadsById,
        threadIdsByRepo,
        turnsById,
        turnIdsByThread,
        itemsById,
        itemIdsByThread,
        approvalsById,
        approvalIdsByThread,
        queueByThread,
        checkpointsById,
        checkpointIdsByThread,
        seqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp,
      };
    }

    case "turn.started":
    case "turn.completed": {
      const turn = ev.data as Turn | undefined;
      if (!ev.threadId || !turn?.id) {
        return {
          ...state,
          seqByThread: nextSeqByThread,
          lastSeq: nextLastSeq,
          needsCatchUp: baseCatchUp,
        };
      }
      const missingOnComplete =
        ev.type === "turn.completed" && !state.turnsById[turn.id];
      const promptSuggestionByThread =
        ev.type === "turn.started" && state.promptSuggestionByThread[ev.threadId]
          ? { ...state.promptSuggestionByThread, [ev.threadId]: "" }
          : state.promptSuggestionByThread;
      return {
        ...state,
        turnsById: { ...state.turnsById, [turn.id]: turn },
        turnIdsByThread: {
          ...state.turnIdsByThread,
          [ev.threadId]: upsertId(state.turnIdsByThread[ev.threadId], turn.id),
        },
        promptSuggestionByThread,
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: missingOnComplete
          ? markCatchUp(ev.threadId, baseCatchUp)
          : baseCatchUp,
      };
    }

    case "prompt.suggestion": {
      if (!ev.threadId) {
        return { ...state, seqByThread: nextSeqByThread, lastSeq: nextLastSeq };
      }
      const data = ev.data as { suggestion?: string } | undefined;
      return {
        ...state,
        promptSuggestionByThread: {
          ...state.promptSuggestionByThread,
          [ev.threadId]: data?.suggestion || "",
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
      };
    }

    case "item.started":
    case "item.updated":
    case "item.completed": {
      const item = ev.data as Item | undefined;
      if (!ev.threadId || !item?.id) {
        return {
          ...state,
          seqByThread: nextSeqByThread,
          lastSeq: nextLastSeq,
          needsCatchUp: baseCatchUp,
        };
      }
      const existingThread = state.threadsById[ev.threadId];
      const threadsById = existingThread
        ? {
            ...state.threadsById,
            [ev.threadId]: {
              ...existingThread,
              updatedAt: ev.time || existingThread.updatedAt,
            },
          }
        : state.threadsById;
      return {
        ...state,
        threadsById,
        itemsById: { ...state.itemsById, [item.id]: item },
        itemIdsByThread: {
          ...state.itemIdsByThread,
          [ev.threadId]: upsertId(state.itemIdsByThread[ev.threadId], item.id),
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    case "item.delta": {
      const data = ev.data as ItemDeltaEventData | undefined;
      if (!ev.threadId || !ev.itemId || !data?.delta) {
        return {
          ...state,
          seqByThread: nextSeqByThread,
          lastSeq: nextLastSeq,
          needsCatchUp: baseCatchUp,
        };
      }
      const existingItem = state.itemsById[ev.itemId];
      if (!existingItem) {
        return {
          ...state,
          seqByThread: nextSeqByThread,
          lastSeq: nextLastSeq,
          needsCatchUp: markCatchUp(ev.threadId, baseCatchUp),
        };
      }
      const payload = (
        existingItem.payload && typeof existingItem.payload === "object"
          ? { ...(existingItem.payload as Record<string, unknown>) }
          : {}
      ) as Record<string, unknown>;
      const field =
        existingItem.kind === "command" ||
        existingItem.kind === "mcp_tool" ||
        existingItem.kind === "read" ||
        existingItem.kind === "search" ||
        existingItem.kind === "web"
          ? "output"
          : "text";
      const prev =
        typeof payload[field] === "string" ? (payload[field] as string) : "";
      payload[field] = prev + data.delta;
      return {
        ...state,
        itemsById: {
          ...state.itemsById,
          [existingItem.id]: { ...existingItem, payload },
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    case "approval.requested":
    case "approval.resolved": {
      const app = ev.data as Approval | undefined;
      if (!ev.threadId || !app?.id) {
        return {
          ...state,
          seqByThread: nextSeqByThread,
          lastSeq: nextLastSeq,
          needsCatchUp: baseCatchUp,
        };
      }
      return {
        ...state,
        approvalsById: { ...state.approvalsById, [app.id]: app },
        approvalIdsByThread: {
          ...state.approvalIdsByThread,
          [ev.threadId]: upsertId(
            state.approvalIdsByThread[ev.threadId],
            app.id,
          ),
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    case "usage.updated": {
      const usage = ev.data as Usage | undefined;
      const existing = ev.threadId ? state.threadsById[ev.threadId] : undefined;
      if (!existing || !usage) {
        return {
          ...state,
          seqByThread: nextSeqByThread,
          lastSeq: nextLastSeq,
          needsCatchUp: baseCatchUp,
        };
      }
      return {
        ...state,
        threadsById: {
          ...state.threadsById,
          [existing.id]: { ...existing, usage },
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    case "queue.updated": {
      if (!ev.threadId || !Array.isArray(ev.data)) {
        return {
          ...state,
          seqByThread: nextSeqByThread,
          lastSeq: nextLastSeq,
          needsCatchUp: baseCatchUp,
        };
      }
      return {
        ...state,
        queueByThread: {
          ...state.queueByThread,
          [ev.threadId]: ev.data as QueuedMessage[],
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    case "checkpoint.created": {
      const cp = ev.data as Checkpoint | undefined;
      if (!ev.threadId || !cp?.id) {
        return {
          ...state,
          seqByThread: nextSeqByThread,
          lastSeq: nextLastSeq,
          needsCatchUp: baseCatchUp,
        };
      }
      return {
        ...state,
        checkpointsById: { ...state.checkpointsById, [cp.id]: cp },
        checkpointIdsByThread: {
          ...state.checkpointIdsByThread,
          [ev.threadId]: upsertId(
            state.checkpointIdsByThread[ev.threadId],
            cp.id,
          ),
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    default:
      return {
        ...state,
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
  }
}

export function selectRepoThreads(
  state: ThreadsNormalizedState,
  repo: string,
): Thread[] {
  const ids = state.threadIdsByRepo[repo] || [];
  const list: Thread[] = [];
  for (const id of ids) {
    const t = state.threadsById[id];
    if (t && (!t.archived || Boolean(t.outcome))) list.push(t);
  }
  return list;
}

export function selectThreadSnapshot(
  state: ThreadsNormalizedState,
  threadId: string,
): ThreadSnapshot | null {
  if (!threadId) return null;
  const thread = state.threadsById[threadId];
  if (!thread) return null;
  if (!Object.prototype.hasOwnProperty.call(state.itemIdsByThread, threadId))
    return null;
  const turns = (state.turnIdsByThread[threadId] || [])
    .map((id) => state.turnsById[id])
    .filter((x): x is Turn => Boolean(x));
  const items = (state.itemIdsByThread[threadId] || [])
    .map((id) => state.itemsById[id])
    .filter((x): x is Item => Boolean(x));
  const approvals = (state.approvalIdsByThread[threadId] || [])
    .map((id) => state.approvalsById[id])
    .filter((x): x is Approval => Boolean(x));
  const checkpoints = (state.checkpointIdsByThread[threadId] || [])
    .map((id) => state.checkpointsById[id])
    .filter((x): x is Checkpoint => Boolean(x));
  return {
    thread,
    turns,
    items,
    approvals,
    queue: state.queueByThread[threadId] || [],
    checkpoints,
    seq: state.seqByThread[threadId] || 0,
  };
}

function draftStorageKey(repo: string, threadId: string): string {
  return `agent-draft:${repo}:${threadId || "new"}`;
}

function readSessionDraft(repo: string, threadId: string): SessionDraft {
  if (!repo) return EMPTY_DRAFT;
  try {
    const raw =
      typeof localStorage !== "undefined"
        ? localStorage.getItem(draftStorageKey(repo, threadId)) ||
          (typeof sessionStorage !== "undefined" &&
            sessionStorage.getItem(draftStorageKey(repo, threadId))) ||
          ""
        : "";
    if (!raw) return EMPTY_DRAFT;
    const parsed = JSON.parse(raw) as Partial<SessionDraft>;
    if (typeof parsed?.prompt === "string") {
      return {
        prompt: parsed.prompt,
        attachment: parsed.attachment || null,
        attachments: parsed.attachments,
        settings: parsed.settings,
        isolated: parsed.isolated,
        reply: parsed.reply,
        route:
          typeof parsed.route?.provider === "string" ? parsed.route : undefined,
      };
    }
  } catch {}
  return EMPTY_DRAFT;
}

function draftSaveError() {
  useWorkspaceStore.getState().setToast(msg("Could not save this draft. Copy your message and attachments before closing the app."));
}

function writeSessionDraft(repo: string, threadId: string, next: SessionDraft) {
  if (!repo || typeof localStorage === "undefined") return;
  const key = draftStorageKey(repo, threadId);
  try {
    const previous = useThreadsStore.getState().drafts[key] ?? readSessionDraft(repo, threadId);
    if (
      !next.prompt &&
      !next.attachment &&
      !next.attachments?.length &&
      !next.settings &&
      !next.route &&
      !next.reply &&
      next.isolated === undefined
    ) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify({
        ...next,
        attachments: next.attachments?.map(compactAttachment),
      }));
    }
    void removeUnusedAttachments(previous.attachments, next.attachments).catch(draftSaveError);
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(key);
  } catch {
    draftSaveError();
  }
}

type ThreadsStoreState = ThreadsNormalizedState & {
  activeThreadId: string;
  heldUnreadId: string;
  activeThreadLoading: boolean;
  selectedByUserByRepo: Record<string, boolean>;
  drafts: Record<string, SessionDraft>;
  agentError: string;
  agentErrorByThread: Record<string, string>;
  loadErrorByThread: Record<string, string>;
  sseStatus: "connected" | "reconnecting" | "offline";
  setActiveThreadId: (
    id: string,
    userInitiated?: boolean,
    repo?: string,
  ) => void;
  setActiveThreadLoading: (loading: boolean) => void;
  setAgentError: (error: string) => void;
  setThreadError: (threadId: string, error: string) => void;
  setSseStatus: (status: "connected" | "reconnecting" | "offline") => void;
  advanceSeq: (seq: number) => void;
  loadRepoThreads: (repos: string[]) => Promise<void>;
  loadThread: (threadId: string) => Promise<ThreadSnapshot | null>;
  catchUpThread: (threadId: string) => Promise<ThreadSnapshot | null>;
  catchUpOpenThreads: () => Promise<void>;
  hydrateList: (repo: string | string[], res: ThreadListResponse) => void;
  hydrateSnapshot: (snap: ThreadSnapshot) => void;
  applyDeltas: (events: Event[]) => void;
  applyEvent: (ev: Event) => { previousStatus?: string; thread?: Thread };
  getDraft: (repo: string, threadId: string) => SessionDraft;
  setDraft: (repo: string, threadId: string, next: SessionDraft) => void;
  clearDraft: (repo: string, threadId: string) => void;
  attachReviewContext: (repo: string, ctx: ReviewContext) => void;
  reset: () => void;
};

const inFlightCatchUps = new Set<string>();

export const useThreadsStore = create<ThreadsStoreState>((set, get) => ({
  ...createInitialThreadsNormalizedState(),
  activeThreadId: "",
  heldUnreadId: "",
  activeThreadLoading: false,
  selectedByUserByRepo: {},
  drafts: {},
  agentError: "",
  agentErrorByThread: {},
  loadErrorByThread: {},
  sseStatus: "connected",
  setActiveThreadId: (id, userInitiated = false, repo) =>
    set((state) => ({
      activeThreadId: id,
      heldUnreadId: state.heldUnreadId === id ? id : "",
      ...(userInitiated && repo
        ? {
            selectedByUserByRepo: {
              ...state.selectedByUserByRepo,
              [repo]: true,
            },
          }
        : {}),
    })),
  setActiveThreadLoading: (activeThreadLoading) => set({ activeThreadLoading }),
  setAgentError: (agentError) => set({ agentError }),
  setThreadError: (threadId, error) =>
    set((state) => {
      if (!threadId) return { agentError: error };
      const next = { ...state.agentErrorByThread };
      if (error) next[threadId] = error;
      else delete next[threadId];
      return { agentErrorByThread: next };
    }),
  setSseStatus: (sseStatus) => set({ sseStatus }),
  advanceSeq: (seq) =>
    set((state) => (seq > state.lastSeq ? { lastSeq: seq } : state)),
  hydrateList: (repo, res) => {
    writeStoredSeq(res.seq);
    set((state) => {
      const next = hydrateThreadListState(state, repo, res);
      const activeGone = Boolean(
        state.activeThreadId && !next.threadsById[state.activeThreadId],
      );
      return {
        ...next,
        ...(activeGone
          ? { activeThreadId: "", heldUnreadId: "", activeThreadLoading: false }
          : {}),
      };
    });
  },
  hydrateSnapshot: (snap) => {
    writeStoredSeq(snap.seq);
    set((state) => {
      const next = hydrateThreadSnapshotState(state, snap);
      if (state.loadErrorByThread[snap.thread.id]) {
        const loadErrorByThread = { ...state.loadErrorByThread };
        delete loadErrorByThread[snap.thread.id];
        return { ...next, loadErrorByThread };
      }
      return next;
    });
  },
  loadRepoThreads: async (repos) => {
    if (!repos.length) return;
    const res = await api<ThreadListResponse>("threads/list", repos.length === 1 ? { repo: repos[0] } : {});
    get().hydrateList(repos, res);
  },
  loadThread: async (threadId) => {
    if (!threadId) {
      set({ activeThreadLoading: false });
      return null;
    }
    set((state) => {
      const loadErrorByThread = { ...state.loadErrorByThread };
      delete loadErrorByThread[threadId];
      return { activeThreadLoading: true, loadErrorByThread };
    });
    try {
      const snap = await api<ThreadSnapshot>("chat/read", { id: threadId });
      get().hydrateSnapshot(snap);
      if (get().activeThreadId === threadId) {
        set({ activeThreadLoading: false });
      }
      return snap;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      set((state) => ({
        activeThreadLoading: state.activeThreadId === threadId ? false : state.activeThreadLoading,
        loadErrorByThread: { ...state.loadErrorByThread, [threadId]: msg },
        agentErrorByThread: { ...state.agentErrorByThread, [threadId]: msg },
      }));
      return null;
    }
  },
  catchUpThread: async (threadId) => {
    if (!threadId || inFlightCatchUps.has(threadId)) return null;
    inFlightCatchUps.add(threadId);
    try {
      const snap = await api<ThreadSnapshot>("chat/read", { id: threadId });
      get().hydrateSnapshot(snap);
      return snap;
    } catch {
      return null;
    } finally {
      inFlightCatchUps.delete(threadId);
    }
  },
  catchUpOpenThreads: async () => {
    const state = get();
    const ids = new Set<string>(Object.keys(state.itemIdsByThread));
    if (state.activeThreadId) ids.add(state.activeThreadId);
    await Promise.all(Array.from(ids).map((id) => state.catchUpThread(id)));
  },
  applyDeltas: (events) => {
    if (!events.length) return;
    set((state) =>
      events.reduce((s, ev) => ({ ...s, ...reduceThreadsEvent(s, ev) }), state),
    );
    const after = get();
    for (const thread of new Set(events.map((ev) => ev.threadId)))
      if (thread && after.needsCatchUp[thread])
        void after.catchUpThread(thread);
  },
  applyEvent: (ev) => {
    const prevThread = ev.threadId ? get().threadsById[ev.threadId] : undefined;
    const previousStatus = prevThread?.status;
    set((state) => {
      const next = reduceThreadsEvent(state, ev);
      const deletedActive =
        ev.type === "thread.deleted" && ev.threadId === state.activeThreadId;
      let heldUnreadId = state.heldUnreadId;
      if (ev.threadId && ev.threadId === state.activeThreadId &&
          ev.seq > (state.seqByThread[ev.threadId] || 0)) {
        const action = ev.type === "thread.attention" && (ev.data as { action: string }).action;
        if (action === "unread") heldUnreadId = ev.threadId;
        if (action === "read" || deletedActive || ev.type === "turn.completed" || ev.type === "approval.requested")
          heldUnreadId = "";
      }
      return {
        ...next,
        heldUnreadId,
        ...(deletedActive
          ? { activeThreadId: "", heldUnreadId: "", activeThreadLoading: false }
          : {}),
      };
    });
    const after = get();
    if (ev.threadId && after.needsCatchUp[ev.threadId]) {
      void after.catchUpThread(ev.threadId);
    }
    return {
      previousStatus,
      thread: ev.threadId
        ? after.threadsById[ev.threadId] || prevThread
        : prevThread,
    };
  },
  getDraft: (repo, threadId) => {
    if (!repo) return EMPTY_DRAFT;
    const key = draftStorageKey(repo, threadId);
    const cached = get().drafts[key];
    if (cached) return cached;
    return readSessionDraft(repo, threadId);
  },
  setDraft: (repo, threadId, next) => {
    if (!repo) return;
    const key = draftStorageKey(repo, threadId);
    writeSessionDraft(repo, threadId, next);
    set((state) => ({ drafts: { ...state.drafts, [key]: next } }));
  },
  clearDraft: (repo, threadId) => {
    if (!repo) return;
    const key = draftStorageKey(repo, threadId);
    writeSessionDraft(repo, threadId, EMPTY_DRAFT);
    set((state) => ({ drafts: { ...state.drafts, [key]: EMPTY_DRAFT } }));
  },
  attachReviewContext: (repo, ctx) => {
    if (!repo) return;
    const threadId = get().activeThreadId;
    const current = get().getDraft(repo, threadId);
    get().setDraft(repo, threadId, { ...current, attachment: ctx });
  },
  reset: () =>
    set({
      ...createInitialThreadsNormalizedState(),
      activeThreadId: "",
      heldUnreadId: "",
      activeThreadLoading: false,
      selectedByUserByRepo: {},
      drafts: {},
      agentError: "",
    }),
}));

export function useSessionDraft(repo: string, threadId: string) {
  const key = draftStorageKey(repo, threadId);
  const cached = useThreadsStore((state) => state.drafts[key]);
  const draft = useMemo(() => cached ?? readSessionDraft(repo, threadId), [cached, repo, threadId]);
  const files = draft.attachments;
  useEffect(() => {
    if (!files?.some(needsDraftContent)) return;
    let active = true;
    void Promise.all(files.map(async (file) => {
      try {
        return await restoreDraftAttachment(file);
      } catch {
        return { ...file, unavailable: true };
      }
    })).then((restored) => {
      if (!active) return;
      const current = useThreadsStore.getState().getDraft(repo, threadId);
      const byKey = new Map(restored.map((item) => [item.draftKey, item]));
      const attachments = current.attachments?.map((item) =>
        needsDraftContent(item) ? byKey.get(item.draftKey) ?? item : item,
      );
      useThreadsStore.setState((state) => ({
        drafts: { ...state.drafts, [key]: { ...current, attachments } },
      }));
    });
    return () => { active = false; };
  }, [key, files, repo, threadId]);
  return draft;
}

const loadingPages = new Map<string, Promise<void>>();

export function chatPageOffsets(threadId: string, keys: string[]) {
  const state = useThreadsStore.getState();
  const ids = state.itemIdsByThread[threadId] || [];
  const offsets = new Set<number>();
  for (const key of keys) {
    if (!state.itemsById[key]?.preview) continue;
    const i = ids.indexOf(key);
    if (i >= 0) offsets.add(Math.floor(i / 200) * 200);
  }
  return [...offsets];
}

export async function loadChatPages(threadId: string, offsets: number[]) {
  await Promise.all(offsets.map((offset) => {
    const key = threadId + ":" + offset;
    const loading = loadingPages.get(key);
    if (loading) return loading;
    const request = api<Item[]>("chat/page", { id: threadId, offset })
      .then((page) => {
        useThreadsStore.setState((s) => {
          const itemsById = { ...s.itemsById };
          for (const item of page)
            if (itemsById[item.id]?.preview) itemsById[item.id] = item;
          return { itemsById };
        });
      })
      .finally(() => loadingPages.delete(key));
    loadingPages.set(key, request);
    return request;
  }));
}
