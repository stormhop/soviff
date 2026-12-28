import { afterEach, describe, expect, it, vi } from "vitest";
import { createThreadListSelector } from "./thread-list";
import {
  createInitialThreadsNormalizedState,
  hydrateThreadListState,
  hydrateThreadSnapshotState,
  reduceThreadsEvent,
  reduceDeltas,
  retainChat,
  trimChatHistory,
  readChat,
  historyBudget,
  loadEarlierChat,
  selectRepoThreads,
  selectThreadSnapshot,
  useThreadsStore,
} from "./threads-store";
import type { Event, Item, Thread, ThreadSnapshot, Turn } from "./types";

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: "t1",
    repo: "/repo/a",
    title: "First thread",
    provider: "codex",
    model: "gpt-5",
    status: "idle",
    settings: {},
    usage: {},
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("thread list subscriptions", () => {
  it("skips invisible activity updates while keeping the latest thread order and status", () => {
    const now = Date.parse("2026-12-01T10:00:20Z");
    const select = createThreadListSelector(now);
    const a = makeThread({ id: "a" });
    const b = makeThread({ id: "b", updatedAt: "2026-12-01T10:00:10Z" });
    const first = select({ threadsById: { a, b } });
    const updated = { ...b, updatedAt: "2026-12-01T10:00:25Z", usage: {} };
    const next = { a, b: updated };
    expect(select({ threadsById: next })).toBe(first);
    expect(createThreadListSelector(now + 60000)({ threadsById: next })).toBe(next);
    const reordered = { ...next, a: { ...a, updatedAt: "2026-12-01T10:00:22Z" } };
    expect(select({ threadsById: reordered })).toBe(reordered);
    const unread = { ...reordered, b: { ...updated, unread: true } };
    expect(select({ threadsById: unread })).toBe(unread);
    const waiting = { ...unread, b: { ...updated, status: "waiting_approval" as const } };
    expect(select({ threadsById: waiting })).toBe(waiting);
    expect(select({ threadsById: { b } })).toEqual({ b });
  });
});

function makeTurn(overrides: Partial<Turn> = {}): Turn {
  return {
    id: "turn-1",
    threadId: "t1",
    index: 1,
    status: "running",
    startedAt: "2026-12-01T10:00:01Z",
    usage: {},
    ...overrides,
  };
}

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "item-1",
    turnId: "turn-1",
    kind: "assistant_message",
    status: "in_progress",
    payload: { text: "Hel" },
    ...overrides,
  };
}

describe("threads normalized event reducer", () => {
  afterEach(() => {
    useThreadsStore.getState().reset();
    vi.restoreAllMocks();
  });

  it("holds an explicit unread mark until the active session changes", () => {
    const { applyEvent, setActiveThreadId } = useThreadsStore.getState();
    const first = makeThread();
    const second = makeThread({ id: "t2" });
    useThreadsStore.setState({ threadsById: { t1: first, t2: second } });
    setActiveThreadId("t1");
    const send = (seq: number, action: string, notificationsMuted?: boolean | null) =>
      applyEvent({ seq, type: "thread.attention", threadId: "t1", time: first.updatedAt, data: { action, notificationsMuted } });
    send(1, "unread");
    send(2, "mute", true);
    expect(useThreadsStore.getState().heldUnreadId).toBe("t1");
    expect(useThreadsStore.getState().threadsById.t1).toMatchObject({ unread: true, notificationsMuted: true });
    expect(useThreadsStore.getState().threadsById.t2).toBe(second);
    setActiveThreadId("t2");
    expect(useThreadsStore.getState().heldUnreadId).toBe("");
    send(3, "read");
    send(4, "unmute", false);
    send(1, "unread");
    expect(useThreadsStore.getState().threadsById.t1).toMatchObject({ unread: false, notificationsMuted: false });
    send(5, "unmute", null);
    expect(useThreadsStore.getState().threadsById.t1.notificationsMuted).toBeUndefined();
  });

  it("applies sequential events and normalizes threads, turns, items, approvals, queue, and checkpoints", () => {
    let state = createInitialThreadsNormalizedState();
    const thread = makeThread();
    const turn = makeTurn();
    const msgItem = makeItem();
    const cmdItem = makeItem({
      id: "item-2",
      kind: "command",
      payload: { command: "go test", output: "ok " },
    });

    const events: Event[] = [
      { seq: 1, threadId: "t1", type: "thread.created", time: "2026-12-01T10:00:00Z", data: thread },
      { seq: 2, threadId: "t1", type: "thread.status", time: "2026-12-01T10:00:01Z", data: { status: "running" } },
      { seq: 3, threadId: "t1", turnId: "turn-1", type: "turn.started", time: "2026-12-01T10:00:01Z", data: turn },
      { seq: 4, threadId: "t1", turnId: "turn-1", itemId: "item-1", type: "item.started", time: "2026-12-01T10:00:02Z", data: msgItem },
      { seq: 5, threadId: "t1", turnId: "turn-1", itemId: "item-1", type: "item.delta", time: "2026-12-01T10:00:03Z", data: { delta: "lo world" } },
      { seq: 6, threadId: "t1", turnId: "turn-1", itemId: "item-2", type: "item.started", time: "2026-12-01T10:00:04Z", data: cmdItem },
      { seq: 7, threadId: "t1", turnId: "turn-1", itemId: "item-2", type: "item.delta", time: "2026-12-01T10:00:05Z", data: { delta: "all pass" } },
      {
        seq: 8,
        threadId: "t1",
        type: "approval.requested",
        time: "2026-12-01T10:00:06Z",
        data: {
          id: "app-1",
          threadId: "t1",
          turnId: "turn-1",
          itemId: "item-2",
          kind: "command",
          summary: "Run tests",
          status: "pending",
          createdAt: "2026-12-01T10:00:06Z",
        },
      },
      {
        seq: 9,
        threadId: "t1",
        type: "usage.updated",
        time: "2026-12-01T10:00:07Z",
        data: { inputTokens: 120, outputTokens: 45 },
      },
      {
        seq: 10,
        threadId: "t1",
        type: "queue.updated",
        time: "2026-12-01T10:00:08Z",
        data: [{ id: "q-1", threadId: "t1", prompt: "next", createdAt: "2026-12-01T10:00:08Z" }],
      },
      {
        seq: 11,
        threadId: "t1",
        type: "checkpoint.created",
        time: "2026-12-01T10:00:09Z",
        data: {
          id: "cp-1",
          threadId: "t1",
          turnId: "turn-1",
          phase: "after",
          ref: "refs/soviff/1",
          commit: "abc123",
          createdAt: "2026-12-01T10:00:09Z",
        },
      },
      {
        seq: 12,
        threadId: "t1",
        turnId: "turn-1",
        type: "turn.completed",
        time: "2026-12-01T10:00:10Z",
        data: { ...turn, status: "completed", endedAt: "2026-12-01T10:00:10Z" },
      },
    ];

    for (const ev of events) {
      state = reduceThreadsEvent(state, ev);
    }

    expect(state.lastSeq).toBe(12);
    expect(state.seqByThread.t1).toBe(12);
    expect(state.needsCatchUp).toEqual({});

    const snap = selectThreadSnapshot(state, "t1");
    expect(snap).not.toBeNull();
    expect(snap!.thread.status).toBe("running");
    expect(snap!.thread.usage).toEqual({ inputTokens: 120, outputTokens: 45 });
    expect(snap!.turns).toHaveLength(1);
    expect(snap!.turns[0].status).toBe("completed");
    expect(snap!.items).toHaveLength(2);
    expect((snap!.items[0].payload as { text: string }).text).toBe("Hello world");
    expect((snap!.items[1].payload as { output: string }).output).toBe("ok all pass");
    expect(snap!.approvals).toHaveLength(1);
    expect(snap!.queue).toHaveLength(1);
    expect(snap!.checkpoints).toHaveLength(1);
  });

  it("ignores duplicate and out-of-order events by seq", () => {
    let state = createInitialThreadsNormalizedState();
    state = reduceThreadsEvent(state, {
      seq: 5,
      threadId: "t1",
      type: "thread.created",
      time: "2026-12-01T10:00:00Z",
      data: makeThread({ title: "Current" }),
    });
    const afterDuplicate = reduceThreadsEvent(state, {
      seq: 5,
      threadId: "t1",
      type: "thread.updated",
      time: "2026-12-01T10:00:01Z",
      data: makeThread({ title: "Duplicate" }),
    });
    const afterStale = reduceThreadsEvent(state, {
      seq: 3,
      threadId: "t1",
      type: "thread.updated",
      time: "2026-12-01T10:00:02Z",
      data: makeThread({ title: "Stale" }),
    });

    expect(afterDuplicate).toBe(state);
    expect(afterStale).toBe(state);
    expect(state.threadsById.t1.title).toBe("Current");
  });

  it("flags catch-up on seq gap or delta for unknown item and clears it upon snapshot hydration", () => {
    const initialSnap: ThreadSnapshot = {
      thread: makeThread(),
      turns: [makeTurn()],
      items: [makeItem({ payload: { text: "Start" } })],
      approvals: [],
      queue: [],
      checkpoints: [],
      seq: 10,
    };

    let state = hydrateThreadSnapshotState(createInitialThreadsNormalizedState(), initialSnap);
    expect(state.needsCatchUp).toEqual({});

    state = reduceThreadsEvent(state, {
      seq: 14,
      threadId: "t1",
      turnId: "turn-1",
      itemId: "item-missing",
      type: "item.delta",
      time: "2026-12-01T10:00:10Z",
      data: { delta: "chunk" },
    });

    expect(state.needsCatchUp.t1).toBe(true);
    expect(state.lastSeq).toBe(14);

    const authoritativeSnap: ThreadSnapshot = {
      ...initialSnap,
      items: [
        makeItem({ payload: { text: "Start" } }),
        makeItem({ id: "item-missing", payload: { text: "full chunk" } }),
      ],
      seq: 15,
    };
    state = hydrateThreadSnapshotState(state, authoritativeSnap);

    expect(state.needsCatchUp.t1).toBeUndefined();
    expect(selectThreadSnapshot(state, "t1")?.items).toHaveLength(2);
    expect(state.lastSeq).toBe(15);
  });

  it("removes all normalized entities when thread.deleted arrives", () => {
    const snap: ThreadSnapshot = {
      thread: makeThread(),
      turns: [makeTurn()],
      items: [makeItem()],
      approvals: [],
      queue: [],
      checkpoints: [],
      seq: 2,
    };
    let state = hydrateThreadSnapshotState(createInitialThreadsNormalizedState(), snap);
    state = reduceThreadsEvent(state, {
      seq: 3,
      threadId: "t1",
      type: "thread.deleted",
      time: "2026-12-01T10:00:05Z",
    });

    expect(state.threadsById.t1).toBeUndefined();
    expect(state.turnsById["turn-1"]).toBeUndefined();
    expect(state.itemsById["item-1"]).toBeUndefined();
    expect(selectRepoThreads(state, "/repo/a")).toEqual([]);
    expect(selectThreadSnapshot(state, "t1")).toBeNull();
  });

  it("sorts repo threads by updatedAt descending on list hydration and updates", () => {
    let state = hydrateThreadListState(createInitialThreadsNormalizedState(), "/repo/a", {
      seq: 4,
      threads: [
        makeThread({ id: "t-old", updatedAt: "2026-12-01T09:00:00Z" }),
        makeThread({ id: "t-new", updatedAt: "2026-12-01T11:00:00Z" }),
      ],
    });
    expect(selectRepoThreads(state, "/repo/a").map((t) => t.id)).toEqual(["t-new", "t-old"]);

    state = reduceThreadsEvent(state, {
      seq: 5,
      threadId: "t-old",
      type: "thread.status",
      time: "2026-12-01T12:00:00Z",
      data: { status: "running" },
    });
    expect(selectRepoThreads(state, "/repo/a").map((t) => t.id)).toEqual(["t-old", "t-new"]);
  });

  it("keeps finished archived threads in the sidebar list and event stream", () => {
    let state = hydrateThreadListState(createInitialThreadsNormalizedState(), "/repo/a", {
      seq: 4,
      threads: [
        makeThread({ id: "finished", archived: true, outcome: "merged" }),
        makeThread({ id: "archived", archived: true }),
      ],
    });
    expect(selectRepoThreads(state, "/repo/a").map((thread) => thread.id)).toEqual(["finished"]);

    state = reduceThreadsEvent(state, {
      seq: 5,
      threadId: "finished",
      type: "thread.updated",
      time: "2026-12-01T12:00:00Z",
      data: makeThread({ id: "finished", archived: true, outcome: "kept" }),
    });
    expect(selectRepoThreads(state, "/repo/a").map((thread) => thread.id)).toEqual(["finished"]);

    state = reduceThreadsEvent(state, {
      seq: 6,
      threadId: "finished",
      type: "thread.updated",
      time: "2026-12-01T12:00:00Z",
      data: makeThread({ id: "finished", archived: true }),
    });
    expect(selectRepoThreads(state, "/repo/a")).toEqual([]);
  });

  it("partitions a shared thread list without losing fresher events or sessions in other projects", () => {
    let state = hydrateThreadListState(createInitialThreadsNormalizedState(), "/other", {
      seq: 1,
      threads: [makeThread({ id: "untouched", repo: "/other" })],
    });
    state = reduceThreadsEvent(state, {
      seq: 9,
      threadId: "newer",
      type: "thread.created",
      time: "2026-12-01T10:00:00Z",
      data: makeThread({ id: "newer", status: "running" }),
    });
    state = hydrateThreadListState(state, ["/repo/a", "/repo/b", "/empty"], {
      seq: 7,
      threads: [
        makeThread({ id: "newer", status: "idle" }),
        makeThread({ id: "second", repo: "/repo/b" }),
        makeThread({ id: "unknown", repo: "/ignore" }),
      ],
    });
    expect(state.threadIdsByRepo).toEqual({
      "/repo/a": ["newer"],
      "/repo/b": ["second"],
      "/empty": [],
      "/other": ["untouched"],
    });
    expect(state.loadedRepos["/empty"]).toBe(true);
    expect(state.threadsById.newer.status).toBe("running");
    expect(state.threadsById.unknown).toBeUndefined();
    expect(state.lastSeq).toBe(9);
  });

  it("prunes stale deleted threads for the hydrated repo during list hydration", () => {
    let state = reduceThreadsEvent(createInitialThreadsNormalizedState(), {
      seq: 3,
      threadId: "t-deleted",
      type: "thread.created",
      time: "2026-12-01T10:00:00Z",
      data: makeThread({ id: "t-deleted", repo: "/repo/a", status: "running" }),
    });
    state = reduceThreadsEvent(state, {
      seq: 4,
      threadId: "t-other",
      type: "thread.created",
      time: "2026-12-01T10:01:00Z",
      data: makeThread({ id: "t-other", repo: "/repo/b" }),
    });

    state = hydrateThreadListState(state, "/repo/a", {
      seq: 10,
      threads: [makeThread({ id: "t-alive", repo: "/repo/a" })],
    });

    expect(state.threadsById["t-deleted"]).toBeUndefined();
    expect(state.threadsById["t-alive"]).toBeDefined();
    expect(state.threadsById["t-other"]).toBeDefined();
    expect(selectRepoThreads(state, "/repo/a").map((t) => t.id)).toEqual(["t-alive"]);
  });

  it("triggers automatic catch-up fetch in store when event detects missing item", async () => {
    const caughtUpSnap: ThreadSnapshot = {
      thread: makeThread({ title: "Caught up" }),
      turns: [makeTurn()],
      items: [makeItem({ id: "item-99", payload: { text: "Recovered" } })],
      approvals: [],
      queue: [],
      checkpoints: [],
      seq: 20,
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify(caughtUpSnap),
    });
    vi.stubGlobal("fetch", fetchMock);

    const store = useThreadsStore.getState();
    store.hydrateSnapshot({
      thread: makeThread(),
      turns: [makeTurn()],
      items: [makeItem()],
      approvals: [],
      queue: [],
      checkpoints: [],
      seq: 10,
    });

    store.applyEvent({
      seq: 15,
      threadId: "t1",
      turnId: "turn-1",
      itemId: "item-99",
      type: "item.delta",
      time: "2026-12-01T10:05:00Z",
      data: { delta: "missing" },
    });

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(useThreadsStore.getState().threadsById.t1.title).toBe("Caught up");
    });

    expect(useThreadsStore.getState().needsCatchUp.t1).toBeUndefined();
    expect(useThreadsStore.getState().itemsById["item-99"]).toBeDefined();
  });
});

it("reflects queue edits, ordering and delivery to the active turn",()=>{
  const state=createInitialThreadsNormalizedState();
  const turn=makeTurn(), thread=makeThread();
  let next=hydrateThreadSnapshotState(state,{thread,turns:[turn],items:[],queue:[],approvals:[],checkpoints:[],seq:1});
  const q=(id:string,prompt:string)=>({id,prompt,threadId:thread.id,createdAt:thread.createdAt});
  const updates=[[q("a","first"),q("b","second")],[q("b","edited"),q("a","first")],[q("a","first")]];
  updates.forEach((data,i)=>{
    next=reduceThreadsEvent(next,{type:"queue.updated",threadId:thread.id,seq:i+2,time:thread.createdAt,data});
    expect(next.queueByThread[thread.id]).toEqual(data);
  });
});

it("keeps reply targets in each chat draft and restores them from storage", ({ onTestFinished }) => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    useThreadsStore.getState().reset();
  });
  const first = useThreadsStore.getState();
  first.setDraft("/repo/a", "chat-a", { prompt: "", attachment: null, reply: { id: "m1", author: "agent", text: "First" } });
  first.setDraft("/repo/a", "chat-b", { prompt: "", attachment: null, reply: { id: "m2", author: "user", text: "Second" } });
  expect(useThreadsStore.getState().getDraft("/repo/a", "chat-a").reply?.id).toBe("m1");
  expect(useThreadsStore.getState().getDraft("/repo/a", "chat-b").reply?.id).toBe("m2");
  useThreadsStore.getState().reset();
  expect(useThreadsStore.getState().getDraft("/repo/a", "chat-a").reply?.author).toBe("agent");
  expect(useThreadsStore.getState().getDraft("/repo/a", "chat-b").reply?.author).toBe("user");
});

describe("bounded chat history", () => {
  const snapshot = (id: string, text = "message"): ThreadSnapshot => ({
    thread: makeThread({ id }),
    items: [makeItem({ id: "i" + id, turnId: "r" + id, status: "completed", payload: { text } })],
    turns: [makeTurn({ id: "r" + id, threadId: id, status: "completed" })],
    approvals: [],
    checkpoints: [],
    queue: [],
    seq: 10,
  });

  afterEach(() => {
    useThreadsStore.getState().reset();
    vi.unstubAllGlobals();
  });

  it("keeps live sessions, limits idle data by count and bytes, and never drops the draft", () => {
    const store = useThreadsStore.getState();
    const release = retainChat("split");
    store.setActiveThreadId("main");
    const running = snapshot("run");
    running.thread.status = "running";
    store.hydrateSnapshot(running);
    for (const id of ["main", "split", "a", "b", "c", "d"]) store.hydrateSnapshot(snapshot(id));
    store.setDraft("/repo/a", "a", { prompt: "keep me", attachment: null });
    store.hydrateSnapshot(snapshot("large", "a".repeat(2200000)));
    trimChatHistory();
    const state = useThreadsStore.getState();
    expect(Object.keys(state.itemIdsByThread).sort()).toEqual(["b", "c", "d", "main", "run", "split"]);
    expect(state.itemsById.ia).toBeUndefined();
    expect(state.turnsById.ra).toBeUndefined();
    expect(state.threadsById.a).toBeDefined();
    expect(state.getDraft("/repo/a", "a").prompt).toBe("keep me");
    release();
  });

  it("releases large older payloads before dropping recent messages", () => {
    const store = useThreadsStore.getState();
    for (const id of ["one", "two"]) {
      const snap = snapshot(id);
      snap.items.unshift(makeItem({
        id: "older-" + id, turnId: "r" + id, status: "completed", payload: { text: "x".repeat(2200000) },
      }));
      store.hydrateSnapshot(snap);
    }
    const pinned = retainChat("two");
    trimChatHistory();
    let state = useThreadsStore.getState();
    expect(state.itemsById["older-one"]).toMatchObject({ preview: true, payload: { text: "x".repeat(192) } });
    expect(state.itemsById["older-two"].preview).toBeFalsy();
    pinned();
    trimChatHistory();
    state = useThreadsStore.getState();
    expect(state.itemsById["older-two"].preview).toBe(true);
    for (const id of ["one", "two"]) {
      expect(state.itemsById["i" + id].payload).toEqual({ text: "message" });
      expect(state.itemIdsByThread[id]).toEqual(["older-" + id, "i" + id]);
    }
  });

  it("deduplicates readers and excludes closed chats from reconnect", async () => {
    const fetch = vi.fn(async (_url, init) => ({
      ok: true,
      text: async () => JSON.stringify(snapshot(JSON.parse(init.body).id)),
    }));
    vi.stubGlobal("fetch", fetch);
    const store = useThreadsStore.getState();
    const release = retainChat("open");
    await Promise.all([store.loadThread("open"), store.catchUpThread("open"), readChat("open")]);
    expect(fetch).toHaveBeenCalledTimes(1);
    store.hydrateSnapshot(snapshot("closed"));
    await store.catchUpOpenThreads();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(useThreadsStore.getState().itemsById.iclosed).toBeUndefined();
    release();
  });

  it("does not restore forgotten data after a late response", async () => {
    let resolve!: (value: string) => void;
    const response = new Promise<string>(done => { resolve = done; });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, text: () => response })));
    const release = retainChat("stale");
    const request = readChat("stale");
    release();
    resolve(JSON.stringify(snapshot("stale")));
    expect(await request).toBeNull();
    expect(useThreadsStore.getState().itemsById.istale).toBeUndefined();
  });

  it("prepends the older cursor without replacing a newer turn or sequence", async () => {
    const tail = { ...snapshot("b"), historyBefore: "ib" };
    const earlier = { ...snapshot("a"), thread: tail.thread, seq: 42 };
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, text: async () => JSON.stringify(earlier) })));
    useThreadsStore.getState().hydrateSnapshot(tail);
    await loadEarlierChat("b");
    useThreadsStore.getState().hydrateSnapshot(tail);
    const state = useThreadsStore.getState();
    expect(state.itemIdsByThread.b).toEqual(["ia", "ib"]);
    expect(state.seqByThread.b).toBe(10);
    expect(state.historyBefore.b).toBe("");
  });

  it("bounds history when paging in either direction and preserves the live tail", async () => {
    const page = (start: number) => ({
      ...snapshot("h"),
      historyBefore: start ? "row" + start : undefined,
      items: Array.from({ length: 800 }, (_, n) =>
        makeItem({ id: "row" + (n + start), turnId: "rh", status: "completed" }),
      ),
    });
    const pages = [...Array.from({ length: 15 }, (_, n) => page(11200 - n * 800)), { ...page(8800), historyAfter: "row9599" }, { ...page(11200), historyBefore: undefined }];
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, text: async () => JSON.stringify(pages.shift()) })));
    useThreadsStore.getState().hydrateSnapshot(page(12000));
    for (let i = 0; i < 15; i++) await loadEarlierChat("h");
    const start = useThreadsStore.getState();
    expect(start.itemIdsByThread.h.length).toBe(historyBudget);
    expect(start.historyAfter.h).toBe("row8799");
    expect(start.historyBefore.h).toBe("");
    expect(start.itemsById.row10000).toBeUndefined();
    await loadEarlierChat("h", undefined, undefined, "forward");
    expect(useThreadsStore.getState().historyAfter.h).toBe("row9599");
    await loadEarlierChat("h", undefined, undefined, "backward");
    const end = useThreadsStore.getState();
    expect(end.historyBefore.h).toBe("row1600");
    expect(end.historyAfter.h).toBe("");
    expect(end.itemIdsByThread.h.at(-1)).toBe("row12799");
    expect(Object.keys(end.itemsById)).toHaveLength(historyBudget);
  });

  it("batches interleaved deltas without modifying the prior snapshot or replaying duplicates", () => {
    const state = hydrateThreadSnapshotState(createInitialThreadsNormalizedState(), snapshot("t", ""));
    const events: Event[] = [11,12,12,11,13].map(seq => ({
      threadId:"t", itemId:"it", type:"item.delta", seq, time:"", data:{delta:String(seq)},
    }));
    const result = reduceDeltas(state, events);
    expect(result).toEqual(events.reduce((s, event) => reduceThreadsEvent(s, event), state));
    expect(result.itemsById.it.payload).toEqual({ text: "111213" });
    expect(state.itemsById.it.payload).toEqual({ text: "" });
  });
});

it("keeps the global draft and each chat independent of project drafts and reloads", ({ onTestFinished }) => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  const state = useThreadsStore.getState();
  onTestFinished(() => {
    vi.unstubAllGlobals();
    state.reset();
  });
  state.setDraft("", "projectless", { prompt: "new", attachment: null });
  state.setDraft("", "first", { prompt: "follow-up", attachment: null });
  state.setDraft("/repo", "first", { prompt: "project", attachment: null });
  state.reset();
  expect(state.getDraft("", "projectless").prompt).toBe("new");
  expect(state.getDraft("", "first").prompt).toBe("follow-up");
  state.clearDraft("", "first");
  expect(state.getDraft("", "first").prompt).toBe("");
  expect(state.getDraft("", "projectless").prompt).toBe("new");
  expect(state.getDraft("/repo", "first").prompt).toBe("project");
});
