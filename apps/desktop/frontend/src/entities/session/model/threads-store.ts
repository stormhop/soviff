import { create } from "zustand";
import { api } from "../../../shared/api/client";
import { writeStoredSeq } from "../../../shared/api/events";
import type { ReviewContext } from "../../diff/model/review-store";
import type {
  Approval, Attachment, TurnSettings,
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

export type SessionDraft = {
  prompt: string;
  attachment: ReviewContext | null;
  attachments?: Attachment[];
  settings?: TurnSettings;
  isolated?: boolean;
  route?: { provider: string; model?: string };
};

export const EMPTY_DRAFT: SessionDraft = { prompt: "", attachment: null };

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
  repo: string,
  res: ThreadListResponse,
): ThreadsNormalizedState {
  const threadsById = { ...state.threadsById };
  const ids: string[] = [];
  for (const t of res.threads || []) {
    if (!t.archived) {
      threadsById[t.id] = t;
      ids.push(t.id);
    }
  }
  const sortedIds = sortThreadIds(ids, threadsById);
  return {
    ...state,
    threadsById,
    threadIdsByRepo: { ...state.threadIdsByRepo, [repo]: sortedIds },
    loadedRepos: { ...state.loadedRepos, [repo]: true },
    lastSeq: Math.max(state.lastSeq, res.seq || 0),
  };
}

export function hydrateThreadSnapshotState(
  state: ThreadsNormalizedState,
  snap: ThreadSnapshot,
): ThreadsNormalizedState {
  const threadId = snap.thread.id;
  const existingSeq = state.seqByThread[threadId] || 0;
  const hasItems = Object.prototype.hasOwnProperty.call(state.itemIdsByThread, threadId);
  if (hasItems && existingSeq > snap.seq && !state.needsCatchUp[threadId]) {
    return state;
  }

  const threadsById = { ...state.threadsById, [threadId]: snap.thread };
  const repo = snap.thread.repo;
  const prevRepoIds = state.threadIdsByRepo[repo] || [];
  const nextRepoIds = snap.thread.archived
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
    approvalIdsByThread: { ...state.approvalIdsByThread, [threadId]: approvalIds },
    queueByThread: { ...state.queueByThread, [threadId]: snap.queue || [] },
    checkpointsById,
    checkpointIdsByThread: { ...state.checkpointIdsByThread, [threadId]: checkpointIds },
    seqByThread: { ...state.seqByThread, [threadId]: Math.max(existingSeq, snap.seq || 0) },
    lastSeq: Math.max(state.lastSeq, snap.seq || 0),
    needsCatchUp,
  };
}

export function reduceThreadsEvent(
  state: ThreadsNormalizedState,
  ev: Event,
): ThreadsNormalizedState {
  if (ev.type === "repo.changed") return state;
  if (ev.seq > 0 && ev.seq <= state.lastSeq) return state;
  if (ev.threadId && ev.seq > 0 && (state.seqByThread[ev.threadId] || 0) >= ev.seq) {
    return state;
  }

  const hasSeqGap = state.lastSeq > 0 && ev.seq > state.lastSeq + 1;
  const nextLastSeq = ev.seq > 0 ? Math.max(state.lastSeq, ev.seq) : state.lastSeq;
  const nextSeqByThread =
    ev.threadId && ev.seq > 0
      ? { ...state.seqByThread, [ev.threadId]: Math.max(state.seqByThread[ev.threadId] || 0, ev.seq) }
      : state.seqByThread;

  const markCatchUp = (threadId: string, base: Record<string, boolean>) =>
    threadId ? { ...base, [threadId]: true } : base;

  const baseCatchUp =
    hasSeqGap && ev.threadId && Object.prototype.hasOwnProperty.call(state.itemIdsByThread, ev.threadId)
      ? markCatchUp(ev.threadId, state.needsCatchUp)
      : state.needsCatchUp;

  switch (ev.type) {
    case "thread.created": {
      const t = ev.data as Thread | undefined;
      if (!t?.id) return { ...state, lastSeq: nextLastSeq, seqByThread: nextSeqByThread };
      const threadsById = { ...state.threadsById, [t.id]: t };
      const prevIds = state.threadIdsByRepo[t.repo] || [];
      const nextIds = t.archived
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

    case "thread.updated": {
      const t = ev.data as Thread | undefined;
      if (!t?.id) return { ...state, lastSeq: nextLastSeq, seqByThread: nextSeqByThread };
      const threadsById = { ...state.threadsById, [t.id]: t };
      const prevIds = state.threadIdsByRepo[t.repo] || [];
      const nextIds = t.archived
        ? prevIds.filter((id) => id !== t.id)
        : sortThreadIds(upsertId(prevIds, t.id), threadsById);
      const from = ev.turnId && state.turnsById[ev.turnId];
      const turnsById = from ? { ...state.turnsById } : state.turnsById;
      if (from) {
        for (const id of state.turnIdsByThread[t.id] || []) {
          const turn = turnsById[id];
          if (turn && turn.index >= from.index) turnsById[id] = { ...turn, status: "reverted" };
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
          needsCatchUp: ev.threadId && !existing ? markCatchUp(ev.threadId, baseCatchUp) : baseCatchUp,
        };
      }
      const updated: Thread = {
        ...existing,
        status: data.status,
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
        threadIdsByRepo[existing.repo] = threadIdsByRepo[existing.repo].filter((x) => x !== id);
      } else {
        for (const repoKey of Object.keys(threadIdsByRepo)) {
          if (threadIdsByRepo[repoKey].includes(id)) {
            threadIdsByRepo[repoKey] = threadIdsByRepo[repoKey].filter((x) => x !== id);
          }
        }
      }

      const turnsById = { ...state.turnsById };
      for (const turnId of state.turnIdsByThread[id] || []) delete turnsById[turnId];
      const turnIdsByThread = { ...state.turnIdsByThread };
      delete turnIdsByThread[id];

      const itemsById = { ...state.itemsById };
      for (const itemId of state.itemIdsByThread[id] || []) delete itemsById[itemId];
      const itemIdsByThread = { ...state.itemIdsByThread };
      delete itemIdsByThread[id];

      const approvalsById = { ...state.approvalsById };
      for (const appId of state.approvalIdsByThread[id] || []) delete approvalsById[appId];
      const approvalIdsByThread = { ...state.approvalIdsByThread };
      delete approvalIdsByThread[id];

      const queueByThread = { ...state.queueByThread };
      delete queueByThread[id];

      const checkpointsById = { ...state.checkpointsById };
      for (const cpId of state.checkpointIdsByThread[id] || []) delete checkpointsById[cpId];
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
        return { ...state, seqByThread: nextSeqByThread, lastSeq: nextLastSeq, needsCatchUp: baseCatchUp };
      }
      const missingOnComplete = ev.type === "turn.completed" && !state.turnsById[turn.id];
      return {
        ...state,
        turnsById: { ...state.turnsById, [turn.id]: turn },
        turnIdsByThread: {
          ...state.turnIdsByThread,
          [ev.threadId]: upsertId(state.turnIdsByThread[ev.threadId], turn.id),
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: missingOnComplete ? markCatchUp(ev.threadId, baseCatchUp) : baseCatchUp,
      };
    }

    case "item.started":
    case "item.completed": {
      const item = ev.data as Item | undefined;
      if (!ev.threadId || !item?.id) {
        return { ...state, seqByThread: nextSeqByThread, lastSeq: nextLastSeq, needsCatchUp: baseCatchUp };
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
        return { ...state, seqByThread: nextSeqByThread, lastSeq: nextLastSeq, needsCatchUp: baseCatchUp };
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
      const field = existingItem.kind === "command" ? "output" : "text";
      const prev = typeof payload[field] === "string" ? (payload[field] as string) : "";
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
        return { ...state, seqByThread: nextSeqByThread, lastSeq: nextLastSeq, needsCatchUp: baseCatchUp };
      }
      return {
        ...state,
        approvalsById: { ...state.approvalsById, [app.id]: app },
        approvalIdsByThread: {
          ...state.approvalIdsByThread,
          [ev.threadId]: upsertId(state.approvalIdsByThread[ev.threadId], app.id),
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
        return { ...state, seqByThread: nextSeqByThread, lastSeq: nextLastSeq, needsCatchUp: baseCatchUp };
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
        return { ...state, seqByThread: nextSeqByThread, lastSeq: nextLastSeq, needsCatchUp: baseCatchUp };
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
        return { ...state, seqByThread: nextSeqByThread, lastSeq: nextLastSeq, needsCatchUp: baseCatchUp };
      }
      return {
        ...state,
        checkpointsById: { ...state.checkpointsById, [cp.id]: cp },
        checkpointIdsByThread: {
          ...state.checkpointIdsByThread,
          [ev.threadId]: upsertId(state.checkpointIdsByThread[ev.threadId], cp.id),
        },
        seqByThread: nextSeqByThread,
        lastSeq: nextLastSeq,
        needsCatchUp: baseCatchUp,
      };
    }

    default:
      return { ...state, seqByThread: nextSeqByThread, lastSeq: nextLastSeq, needsCatchUp: baseCatchUp };
  }
}

export function selectRepoThreads(state: ThreadsNormalizedState, repo: string): Thread[] {
  const ids = state.threadIdsByRepo[repo] || [];
  const list: Thread[] = [];
  for (const id of ids) {
    const t = state.threadsById[id];
    if (t && !t.archived) list.push(t);
  }
  return list;
}

export function selectSessionsByRepo(state: ThreadsNormalizedState): Record<string, Thread[]> {
  const out: Record<string, Thread[]> = {};
  for (const repo of Object.keys(state.threadIdsByRepo)) {
    out[repo] = selectRepoThreads(state, repo);
  }
  return out;
}

export function selectThreadSnapshot(
  state: ThreadsNormalizedState,
  threadId: string,
): ThreadSnapshot | null {
  if (!threadId) return null;
  const thread = state.threadsById[threadId];
  if (!thread) return null;
  if (!Object.prototype.hasOwnProperty.call(state.itemIdsByThread, threadId)) return null;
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
      typeof sessionStorage !== "undefined"
        ? sessionStorage.getItem(draftStorageKey(repo, threadId)) || ""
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
        route: typeof parsed.route?.provider === "string" ? parsed.route : undefined,
      };
    }
  } catch {}
  return EMPTY_DRAFT;
}

function writeSessionDraft(repo: string, threadId: string, next: SessionDraft) {
  if (!repo || typeof sessionStorage === "undefined") return;
  const key = draftStorageKey(repo, threadId);
  try {
    if (!next.prompt && !next.attachment && !next.attachments?.length && !next.settings && !next.route && next.isolated === undefined) {
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, JSON.stringify(next));
    }
  } catch {}
}

type ThreadsStoreState = ThreadsNormalizedState & {
  activeThreadId: string;
  activeThreadLoading: boolean;
  selectedByUserByRepo: Record<string, boolean>;
  drafts: Record<string, SessionDraft>;
  agentError: string;
  setActiveThreadId: (id: string, userInitiated?: boolean, repo?: string) => void;
  setActiveThreadLoading: (loading: boolean) => void;
  setAgentError: (error: string) => void;
  loadRepoThreads: (repo: string) => Promise<Thread[]>;
  loadThread: (threadId: string) => Promise<ThreadSnapshot | null>;
  catchUpThread: (threadId: string) => Promise<ThreadSnapshot | null>;
  hydrateList: (repo: string, res: ThreadListResponse) => void;
  hydrateSnapshot: (snap: ThreadSnapshot) => void;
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
  activeThreadLoading: false,
  selectedByUserByRepo: {},
  drafts: {},
  agentError: "",
  setActiveThreadId: (id, userInitiated = false, repo) =>
    set((state) => ({
      activeThreadId: id,
      ...(userInitiated && repo
        ? { selectedByUserByRepo: { ...state.selectedByUserByRepo, [repo]: true } }
        : {}),
    })),
  setActiveThreadLoading: (activeThreadLoading) => set({ activeThreadLoading }),
  setAgentError: (agentError) => set({ agentError }),
  hydrateList: (repo, res) => {
    writeStoredSeq(res.seq);
    set((state) => hydrateThreadListState(state, repo, res));
  },
  hydrateSnapshot: (snap) => {
    writeStoredSeq(snap.seq);
    set((state) => hydrateThreadSnapshotState(state, snap));
  },
  loadRepoThreads: async (repo) => {
    if (!repo) return [];
    const res = await api<ThreadListResponse>("threads/list", { repo });
    get().hydrateList(repo, res);
    return selectRepoThreads(get(), repo);
  },
  loadThread: async (threadId) => {
    if (!threadId) {
      set({ activeThreadLoading: false });
      return null;
    }
    set({ activeThreadLoading: true, agentError: "" });
    try {
      const snap = await api<ThreadSnapshot>("thread/get", { id: threadId });
      get().hydrateSnapshot(snap);
      if (get().activeThreadId === threadId) {
        set({ activeThreadLoading: false });
      }
      return snap;
    } catch (e) {
      if (get().activeThreadId === threadId) {
        set({
          activeThreadLoading: false,
          agentError: e instanceof Error ? e.message : String(e),
        });
      }
      return null;
    }
  },
  catchUpThread: async (threadId) => {
    if (!threadId || inFlightCatchUps.has(threadId)) return null;
    inFlightCatchUps.add(threadId);
    try {
      const snap = await api<ThreadSnapshot>("thread/get", { id: threadId });
      get().hydrateSnapshot(snap);
      return snap;
    } catch {
      return null;
    } finally {
      inFlightCatchUps.delete(threadId);
    }
  },
  applyEvent: (ev) => {
    const prevThread = ev.threadId ? get().threadsById[ev.threadId] : undefined;
    const previousStatus = prevThread?.status;
    set((state) => {
      const next = reduceThreadsEvent(state, ev);
      const deletedActive = ev.type === "thread.deleted" && ev.threadId === state.activeThreadId;
      return {
        ...next,
        ...(deletedActive ? { activeThreadId: "", activeThreadLoading: false } : {}),
      };
    });
    const after = get();
    if (ev.threadId && after.needsCatchUp[ev.threadId]) {
      void after.catchUpThread(ev.threadId);
    }
    return {
      previousStatus,
      thread: ev.threadId ? after.threadsById[ev.threadId] || prevThread : prevThread,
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
    set((state) => {
      const drafts = { ...state.drafts };
      delete drafts[key];
      return { drafts };
    });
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
      activeThreadLoading: false,
      selectedByUserByRepo: {},
      drafts: {},
      agentError: "",
    }),
}));
