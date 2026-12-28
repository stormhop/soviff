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
  teamSnapshot?: import("./generated").Team;
  reply?: ChatReply;
};

const EMPTY_DRAFT: SessionDraft = { prompt: "", attachment: null };

export type ThreadsNormalizedState = {
  threadsById: Record<string, Thread>;
  threadIdsByRepo: Record<string, string[]>;
  loadedRepos: Record<string, boolean>;
  turnsById: Record<string, Turn>;
  turnIdsByThread: Record<string, string[]>;
  historyBefore: Record<string, string>;
  historyAfter: Record<string, string>;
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
    historyBefore: {},
    historyAfter: {},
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

function withoutHistory(state: ThreadsNormalizedState, id: string) {
  const remove = <T>(records: Record<string, T>, keys: string[]) => {
    const next = { ...records };
    for (const key of keys) delete next[key];
    return next;
  };
  return {
    itemsById: remove(state.itemsById, state.itemIdsByThread[id] ?? []),
    itemIdsByThread: remove(state.itemIdsByThread, [id]),
    turnsById: remove(state.turnsById, state.turnIdsByThread[id] ?? []),
    turnIdsByThread: remove(state.turnIdsByThread, [id]),
    approvalsById: remove(state.approvalsById, state.approvalIdsByThread[id] ?? []),
    approvalIdsByThread: remove(state.approvalIdsByThread, [id]),
    checkpointsById: remove(state.checkpointsById, state.checkpointIdsByThread[id] ?? []),
    checkpointIdsByThread: remove(state.checkpointIdsByThread, [id]),
    promptSuggestionByThread: remove(state.promptSuggestionByThread, [id]),
    queueByThread: remove(state.queueByThread, [id]),
    needsCatchUp: remove(state.needsCatchUp, [id]),
    historyBefore: remove(state.historyBefore, [id]),
    historyAfter: remove(state.historyAfter, [id]),
  };
}

export function hydrateThreadSnapshotState(
  state: ThreadsNormalizedState,
  snap: ThreadSnapshot,
): ThreadsNormalizedState {
  const threadId = snap.thread.id;
  const existingSeq = state.seqByThread[threadId] || 0;
  const hasItems = state.historyBefore[threadId] !== undefined;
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

  const fresh = withoutHistory(state, threadId);
  const turnsById = fresh.turnsById;
  const turnIds: string[] = [];
  for (const turn of snap.turns || []) {
    turnsById[turn.id] = turn;
    turnIds.push(turn.id);
  }

  const itemsById = fresh.itemsById;
  const itemIds: string[] = [];
  for (const item of snap.items || []) {
    const old = state.itemsById[item.id];
    itemsById[item.id] = item.preview && old && !old.preview && old.status === item.status ? old : item;
    itemIds.push(item.id);
  }

  const approvalsById = fresh.approvalsById;
  const approvalIds: string[] = [];
  for (const app of snap.approvals || []) {
    approvalsById[app.id] = app;
    approvalIds.push(app.id);
  }

  const checkpointsById = fresh.checkpointsById;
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
    historyBefore: { ...state.historyBefore, [threadId]: snap.historyBefore ?? "" },
    historyAfter: { ...state.historyAfter, [threadId]: snap.historyAfter ?? "" },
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
  batchItems?: Record<string, Item>,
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

      const seqByThread = { ...state.seqByThread };
      delete seqByThread[id];

      const needsCatchUp = { ...state.needsCatchUp };
      delete needsCatchUp[id];

      return {
        ...state,
        threadsById,
        threadIdsByRepo,
        ...withoutHistory(state, id),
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
          [ev.threadId]: state.itemsById[item.id]
            ? state.itemIdsByThread[ev.threadId].slice()
            : [...(state.itemIdsByThread[ev.threadId] ?? []), item.id],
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
      const updated = batchItems ?? { ...state.itemsById };
      updated[existingItem.id] = { ...existingItem, payload };
      const streamOnly = existingItem.status === "in_progress" && !existingItem.preview && (
        existingItem.kind === "assistant_message" && (!!prev.trim() || !data.delta.trim()) ||
        existingItem.kind === "reasoning" || existingItem.kind === "command" || existingItem.kind === "subagent"
      );
      return {
        ...state,
        itemsById: updated,
        itemIdsByThread: streamOnly ? state.itemIdsByThread : {
          ...state.itemIdsByThread,
          [ev.threadId]: state.itemIdsByThread[ev.threadId].slice(),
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
    historyBefore: state.historyBefore[threadId] || undefined,
    historyAfter: state.historyAfter[threadId] || undefined,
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

export function relocateProjectChats(previous: string, next: string) {
  if (previous === next) return;
  const prefix = `agent-draft:${previous}:`;
  const belongs = (key: string) => key.startsWith(prefix) && !key.slice(prefix.length).includes(":");
  const destination = (key: string) => draftStorageKey(next, key.slice(prefix.length));
  try {
    for (const storage of [localStorage, sessionStorage]) {
      for (const key of Object.keys(storage).filter(belongs)) {
        const value = storage.getItem(key);
        if (value !== null && storage.getItem(destination(key)) === null) {
          storage.setItem(destination(key), value);
          storage.removeItem(key);
        }
      }
    }
  } catch {
    draftSaveError();
  }
  useThreadsStore.setState((state) => {
    const drafts = { ...state.drafts };
    for (const key of Object.keys(drafts).filter(belongs)) {
      drafts[destination(key)] ??= drafts[key];
      delete drafts[key];
    }
    const threadsById = { ...state.threadsById };
    for (const thread of Object.values(threadsById)) {
      if (thread.repo !== previous) continue;
      threadsById[thread.id] = {
        ...thread,
        repo: next,
        workspacePath: thread.workspacePath === previous ? next : thread.workspacePath,
        worktree: thread.worktree === previous ? next : thread.worktree,
      };
    }
    const threadIdsByRepo = { ...state.threadIdsByRepo };
    threadIdsByRepo[next] = threadIdsByRepo[previous] ?? threadIdsByRepo[next] ?? [];
    delete threadIdsByRepo[previous];
    const loadedRepos = { ...state.loadedRepos };
    delete loadedRepos[previous];
    return { drafts, threadsById, threadIdsByRepo, loadedRepos };
  });
}

function readSessionDraft(repo: string, threadId: string): SessionDraft {
  if (!repo && !threadId) return EMPTY_DRAFT;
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
        teamSnapshot: parsed.teamSnapshot?.coordinator?.provider && parsed.teamSnapshot?.implementation?.provider ? parsed.teamSnapshot : undefined,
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
  if ((!repo && !threadId) || typeof localStorage === "undefined") return;
  const key = draftStorageKey(repo, threadId);
  try {
    const previous = useThreadsStore.getState().drafts[key] ?? readSessionDraft(repo, threadId);
    if (
      !next.prompt &&
      !next.attachment &&
      !next.attachments?.length &&
      !next.settings &&
      !next.route &&
      !next.teamSnapshot &&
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

const readers = new Map<string, number>();
const idleChats = new Map<string, number>();
const requests = new Map<string, { controller: AbortController; promise: Promise<ThreadSnapshot | null> }>();
export const maxIdleChats = 3;
const maxIdleBytes = 4 * 1024 * 1024;

function protectedChat(state: ThreadsStoreState, id: string) {
  return readers.has(id) || state.activeThreadId === id ||
    ["starting", "running", "paused", "waiting_approval"].includes(state.threadsById[id]?.status) ||
    !!state.queueByThread[id]?.length ||
    state.approvalIdsByThread[id]?.some(key => state.approvalsById[key]?.status === "pending");
}

function forgetRequest(id: string) {
  requests.get(id)?.controller.abort();
  requests.delete(id);
  idleChats.delete(id);
}

const retainedBytes = new WeakMap<object, number>();

function historyBytes(value: unknown): number {
  if (typeof value === "string") return value.length * 2;
  if (!value || typeof value !== "object") return 8;
  const known = retainedBytes.get(value);
  if (known !== undefined) return known;
  let bytes = 32;
  if (Array.isArray(value)) {
    for (const entry of value) bytes += 8 + historyBytes(entry);
  } else {
    for (const entry of Object.values(value)) bytes += 16 + historyBytes(entry);
  }
  retainedBytes.set(value, bytes);
  return bytes;
}

function compactIdleHistory(snapshot: ThreadSnapshot) {
  const size = historyBytes(snapshot);
  const budget = maxIdleBytes / maxIdleChats;
  if (size <= budget || snapshot.items.length < 2) return size;
  const items = snapshot.items.slice();
  let bytes = size;
  let changed = false;
  const message = (item: Item) => item.kind === "user_message" || item.kind === "assistant_message";
  const older = items.slice(0, -1).map((_, i) => i);
  for (const i of [...older.filter((i) => !message(items[i])), ...older.filter((i) => message(items[i]))]) {
    if (bytes <= budget) break;
    const item = items[i];
    if (item.preview || item.status === "in_progress") continue;
    const { text, phase } = (item.payload ?? {}) as { text?: string; phase?: string };
    const excerpt = typeof text === "string" ? Array.from(text.slice(0, 192)).join("") : "";
    const preview = { ...item, preview: true, payload: { text: excerpt, ...(phase && { phase }) } };
    const saved = historyBytes(item) - historyBytes(preview);
    if (saved <= 0) continue;
    bytes -= saved;
    items[i] = preview;
    changed = true;
  }
  if (changed && bytes <= maxIdleBytes) {
    const id = snapshot.thread.id;
    useThreadsStore.setState(s => {
      const itemsById = { ...s.itemsById };
      for (const item of items) itemsById[item.id] = item;
      return { itemsById, itemIdsByThread: { ...s.itemIdsByThread, [id]: s.itemIdsByThread[id].slice() } };
    });
  }
  return bytes;
}

export function trimChatHistory() {
  const state = useThreadsStore.getState();
  for (const id of Object.keys(state.itemIdsByThread)) {
    if (protectedChat(state, id)) {
      idleChats.delete(id);
    } else if (!idleChats.has(id)) {
      const snapshot = selectThreadSnapshot(state, id);
      idleChats.set(id, snapshot ? compactIdleHistory(snapshot) : Infinity);
    }
  }
  let bytes = 0;
  let count = 0;
  for (const [id, size] of [...idleChats].reverse()) {
    if (count < maxIdleChats && bytes + size <= maxIdleBytes) {
      count++;
      bytes += size;
      continue;
    }
    forgetRequest(id);
    useThreadsStore.setState(s => withoutHistory(s, id));
  }
}

let trimTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleTrim() {
  if (trimTimer !== undefined) return;
  trimTimer = setTimeout(() => {
    trimTimer = undefined;
    trimChatHistory();
  }, 250);
}

export function retainChat(id: string) {
  readers.set(id, (readers.get(id) ?? 0) + 1);
  idleChats.delete(id);
  return () => {
    const left = (readers.get(id) ?? 1) - 1;
    if (left) readers.set(id, left);
    else {
      readers.delete(id);
      if (!protectedChat(useThreadsStore.getState(), id)) forgetRequest(id);
      scheduleTrim();
    }
  };
}

export function readChat(id: string) {
  const current = requests.get(id);
  if (current) return current.promise;
  const controller = new AbortController();
  const promise = api<ThreadSnapshot>("chat/read", { id }, controller.signal)
    .then(snap => {
      if (controller.signal.aborted) return null;
      useThreadsStore.getState().hydrateSnapshot(snap);
      return snap;
    })
    .catch(error => {
      if (controller.signal.aborted) return null;
      throw error;
    })
    .finally(() => {
      if (requests.get(id)?.controller === controller) requests.delete(id);
    });
  requests.set(id, { controller, promise });
  return promise;
}

export function reduceDeltas(state: ThreadsNormalizedState, events: Event[]) {
  const items = { ...state.itemsById };
  let next = state;
  for (const event of events) {
    if (event.type !== "item.delta") throw new Error("Expected item.delta");
    next = reduceThreadsEvent(next, event, items);
  }
  return next;
}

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
    idleChats.delete(snap.thread.id);
    scheduleTrim();
    writeStoredSeq(snap.seq);
    set((state) => {
      const current = snap.historyBefore && selectThreadSnapshot(state, snap.thread.id);
      const boundary = current ? current.items.findIndex(item => item.id === snap.historyBefore) : -1;
      if (current && boundary > 0) {
        snap = mergeHistory(sliceHistory(current, 0, boundary), snap);
        if (current.historyAfter && snap.items.some(i => i.id === current.historyAfter)) {
          snap.historyAfter = current.historyAfter;
        }
      }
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
      const snap = await readChat(threadId);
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
    if (!threadId) return null;
    return readChat(threadId).catch(() => null);
  },
  catchUpOpenThreads: async () => {
    const state = get();
    const ids = new Set([...readers.keys(), ...Object.keys(state.itemIdsByThread)]);
    for (const thread of Object.values(state.threadsById)) {
      if (protectedChat(state, thread.id)) ids.add(thread.id);
    }
    if (state.activeThreadId) ids.add(state.activeThreadId);
    const open: string[] = [];
    for (const id of ids) {
      if (protectedChat(state, id)) open.push(id);
      else {
        forgetRequest(id);
        set(s => withoutHistory(s, id));
      }
    }
    const pending = open.values();
    await Promise.all(Array.from({ length: Math.min(open.length, 3) }, async () => {
      for (const id of pending) {
        if (protectedChat(get(), id)) await get().catchUpThread(id);
      }
    }));
  },
  applyDeltas: (events) => {
    if (!events.length) return;
    set(state => reduceDeltas(state, events));
    const after = get();
    for (const thread of new Set(events.map((ev) => ev.threadId)))
      if (thread && after.needsCatchUp[thread])
        void after.catchUpThread(thread);
  },
  applyEvent: (ev) => {
    const prevThread = ev.threadId ? get().threadsById[ev.threadId] : undefined;
    const previousStatus = prevThread?.status;
    if (ev.threadId) {
      if (ev.type === "thread.deleted") forgetRequest(ev.threadId);
      else if (ev.type !== "item.delta" && (idleChats.delete(ev.threadId) || ev.type === "thread.status" || ev.type === "turn.completed" || ev.type === "queue.updated" || ev.type === "approval.resolved")) scheduleTrim();
    }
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
    if (!repo && !threadId) return EMPTY_DRAFT;
    const key = draftStorageKey(repo, threadId);
    const cached = get().drafts[key];
    if (cached) return cached;
    return readSessionDraft(repo, threadId);
  },
  setDraft: (repo, threadId, next) => {
    if (!repo && !threadId) return;
    const key = draftStorageKey(repo, threadId);
    writeSessionDraft(repo, threadId, next);
    set((state) => ({ drafts: { ...state.drafts, [key]: next } }));
  },
  clearDraft: (repo, threadId) => {
    if (!repo && !threadId) return;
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
  reset: () => {
    for (const id of requests.keys()) forgetRequest(id);
    idleChats.clear();
    readers.clear();
    clearTimeout(trimTimer);
    trimTimer = undefined;
    set({
      ...createInitialThreadsNormalizedState(),
      activeThreadId: "",
      heldUnreadId: "",
      activeThreadLoading: false,
      selectedByUserByRepo: {},
      drafts: {},
      agentError: "",
    });
  },
}));

export function useSessionDraftRoute(repo: string, threadId: string) {
  const key = draftStorageKey(repo, threadId);
  const route = useThreadsStore((state) => {
    const draft = state.drafts[key];
    return draft ? draft.route ?? null : undefined;
  });
  return useMemo(() => route === undefined ? readSessionDraft(repo, threadId).route : route, [route, repo, threadId]);
}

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

function prepend<T extends { id: string }>(older: T[], newer: T[]) {
  const current = new Set(newer.map(item => item.id));
  return older.filter(item => !current.has(item.id)).concat(newer);
}

function mergeHistory(older: ThreadSnapshot, newer: ThreadSnapshot): ThreadSnapshot {
  return {
    ...newer,
    historyBefore: older.historyBefore,
    turns: prepend(older.turns, newer.turns),
    items: prepend(older.items, newer.items),
    approvals: prepend(older.approvals, newer.approvals),
    checkpoints: prepend(older.checkpoints, newer.checkpoints),
  };
}

function sliceHistory(snapshot: ThreadSnapshot, start: number, end?: number): ThreadSnapshot {
  const items = snapshot.items.slice(start, end);
  const ids = new Set(items.map(item => item.turnId));
  return {
    ...snapshot,
    items,
    turns: snapshot.turns.filter(t => ids.has(t.id) || t.status === "running"),
    approvals: snapshot.approvals.filter(a => a.status === "pending" || ids.has(a.turnId)),
    checkpoints: snapshot.checkpoints.filter(c => ids.has(c.turnId)),
  };
}

const recentItems = 800;
export const historyBudget = 12 * recentItems;

function limitHistory(snapshot: ThreadSnapshot, direction?: "forward" | "backward") {
  const size = snapshot.items.length;
  if (size <= historyBudget) return snapshot;
  const gap = snapshot.historyAfter ? snapshot.items.findIndex(item => item.id === snapshot.historyAfter) + 1 : 0;
  if (direction) {
    const start = direction === "backward" && gap && size - gap >= recentItems * 2
      ? Math.max(gap, size - historyBudget) : size - historyBudget;
    const trimmed = sliceHistory(snapshot, start);
    trimmed.historyBefore = trimmed.items[0].id;
    if (gap <= start) trimmed.historyAfter = undefined;
    return trimmed;
  }
  const end = Math.min(gap || size, historyBudget - recentItems);
  const trimmed = mergeHistory(sliceHistory(snapshot, 0, end), sliceHistory(snapshot, -recentItems));
  trimmed.historyAfter = trimmed.items[end - 1].id;
  return trimmed;
}

export async function loadEarlierChat(id: string, target?: string, signal?: AbortSignal, direction?: "forward" | "backward") {
  const state = useThreadsStore.getState();
  const ids = state.itemIdsByThread[id];
  if (!ids || signal?.aborted || (target && state.itemsById[target])) return;
  const after = state.historyAfter[id];
  const split = after ? ids.indexOf(after) + 1 : 0;
  if (direction && !split) return;
  const cursor = split && (target || direction) ? ids[split] : state.historyBefore[id];
  if (!cursor) return;
  const page = await api<ThreadSnapshot>("chat/earlier", {
    id, itemId: cursor, entityId: target, action: direction, afterItemId: direction && after,
  }, signal);
  if (signal?.aborted) return;
  useThreadsStore.setState(s => {
    if (s.historyBefore[id] !== state.historyBefore[id] || s.historyAfter[id] !== after) return s;
    const current = selectThreadSnapshot(s, id);
    if (!current) return s;
    let merged: ThreadSnapshot;
    if (direction) {
      const prefix = sliceHistory(current, 0, split);
      const suffix = sliceHistory(current, split);
      merged = mergeHistory(prefix, mergeHistory(page, suffix));
      merged.historyAfter = direction === "forward" ? page.historyAfter : page.historyBefore ? after : undefined;
    } else if (target) {
      merged = mergeHistory(page, split ? sliceHistory(current, split) : current);
      merged.historyAfter = page.historyAfter;
    } else {
      merged = mergeHistory(page, current);
    }
    return hydrateThreadSnapshotState(s, limitHistory(merged, direction));
  });
}

export function chatPageOffsets(threadId: string, keys: string[]) {
  const state = useThreadsStore.getState();
  const ids = state.itemIdsByThread[threadId] || [];
  const split = state.historyAfter[threadId] ? ids.indexOf(state.historyAfter[threadId]) + 1 : 0;
  const offsets = new Set<number>();
  for (const key of keys) {
    if (!state.itemsById[key]?.preview) continue;
    const i = ids.indexOf(key);
    const start = i >= split ? split : 0;
    if (i >= 0) offsets.add(start + Math.floor((i - start) / 200) * 200);
  }
  return [...offsets];
}

export async function loadChatPages(threadId: string, offsets: number[]) {
  await Promise.all(offsets.map((offset) => {
    const itemId = useThreadsStore.getState().itemIdsByThread[threadId]?.[offset];
    if (!itemId) return;
    const key = threadId + ":" + itemId;
    const loading = loadingPages.get(key);
    if (loading) return loading;
    const request = api<Item[]>("chat/page", { id: threadId, itemId, offset })
      .then((page) => {
        useThreadsStore.setState((s) => {
          const ids = s.itemIdsByThread[threadId];
          if (!ids || !ids.includes(itemId)) return s;
          const itemsById = { ...s.itemsById };
          for (const item of page)
            if (itemsById[item.id]?.preview) itemsById[item.id] = item;
          idleChats.delete(threadId);
          scheduleTrim();
          return { itemsById, itemIdsByThread: { ...s.itemIdsByThread, [threadId]: ids.slice() } };
        });
      })
      .finally(() => loadingPages.delete(key));
    loadingPages.set(key, request);
    return request;
  }));
}
