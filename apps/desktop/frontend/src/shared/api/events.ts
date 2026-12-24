import { nativeWindow, osPlatform } from "../../app/platform";
import { api } from "./client";
import type { Event, EventType } from "../../entities/session/model/generated";

const EVENT_TYPES: EventType[] = [
  "orchestration.updated",
  "orchestration.worker.closed",
  "activity.created",
  "activity.updated",
  "settings.updated",
  "agent.runtime.updated",
  "account.sign-in",
  "project.updated",
  "project.removed",
  "workspace.created",
  "workspace.updated",
  "workspace.removed",
  "pty.cleared",
  "pty.title",
  "pty.account-switch",
  "pty.bell",
  "pty.exited",
  "thread.created",
  "thread.updated",
  "thread.attention",
  "thread.status",
  "thread.deleted",
  "turn.started",
  "turn.completed",
  "prompt.suggestion",
  "item.started",
  "item.delta",
  "item.completed",
  "item.updated",
  "approval.requested",
  "approval.resolved",
  "usage.updated",
  "queue.updated",
  "checkpoint.created",
  "diff.comments.changed",
  "fs.changed",
  "repo.changed",
];

const SEQ_STORAGE_KEY = "hk-event-seq";

function readStoredSeq(): number {
  try {
    const raw = sessionStorage.getItem(SEQ_STORAGE_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

export function writeStoredSeq(seq: number) {
  if (!Number.isFinite(seq) || seq <= 0) return;
  try {
    const current = readStoredSeq();
    if (seq > current) {
      sessionStorage.setItem(SEQ_STORAGE_KEY, String(Math.floor(seq)));
    }
  } catch {}
}

export type SubscribeEventsOptions = {
  since?: number;
  client?: string;
  getRepos?: () => string[];
  threadId?: string;
  repos?: string[];
  onEvent: (ev: Event) => void;
  onOpen?: () => void;
  onError?: () => void;
};

export function subscribeEvents(opts: SubscribeEventsOptions): () => void {
  let closed = false;
  let source: EventSource | null = null;
  let reconnectTimer: number | null = null;
  let retryAttempt = 0;
  let lastSeq = opts.since ?? readStoredSeq();

  let flushTimer: number | undefined;
  const flush = () => {
    window.clearTimeout(flushTimer);
    flushTimer = undefined;
    writeStoredSeq(lastSeq);
  };
  const buildURL = (endpoint: string) => {
    const params = new URLSearchParams();
    if (lastSeq > 0) params.set("since", String(lastSeq));
    if (opts.client) params.set("client", opts.client);
    if (opts.threadId) params.set("thread", opts.threadId);
    for (const r of opts.getRepos?.() || opts.repos || []) {
      if (r) params.append("repo", r);
    }
    const qs = params.toString();
    return qs ? `${endpoint}?${qs}` : endpoint;
  };

  const handleMessage = (raw: MessageEvent) => {
    try {
      const ev = JSON.parse(String(raw.data)) as Event;
      if (typeof ev.seq === "number" && ev.seq > lastSeq) {
        lastSeq = ev.seq;
        if (flushTimer === undefined)
          flushTimer = window.setTimeout(flush, 1000);
      }
      if (ev.type.startsWith("pty."))
        window.dispatchEvent(new CustomEvent(ev.type, { detail: ev.data }));
      opts.onEvent(ev);
    } catch {}
  };

  const cleanupSource = () => {
    if (!source) return;
    for (const type of EVENT_TYPES) {
      source.removeEventListener(type, handleMessage);
    }
    source.onerror = null;
    source.onopen = null;
    source.close();
    source = null;
  };

  let attempt = 0;
  const retry = () => {
    if (closed || reconnectTimer !== null) return;
    opts.onError?.();
    cleanupSource();
    const base = Math.min(8000, 1000 * Math.pow(2, retryAttempt));
    retryAttempt = Math.min(retryAttempt + 1, 4);
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, base + Math.floor(Math.random() * 400));
  };

  const connect = async () => {
    if (closed) return;
    const generation = ++attempt;
    cleanupSource();
    let es: EventSource;
    try {
      const endpoint = nativeWindow && osPlatform === "win"
        ? await api<string>("events/transport")
        : "/api/events";
      if (closed || generation !== attempt) return;
      es = new EventSource(buildURL(endpoint));
    } catch {
      if (generation === attempt) retry();
      return;
    }
    source = es;
    for (const type of EVENT_TYPES) {
      es.addEventListener(type, handleMessage);
    }
    es.onopen = () => {
      retryAttempt = 0;
      opts.onOpen?.();
    };
    es.onerror = () => {
      if (source === es) retry();
    };
  };

  const suspend = () => {
    flush();
    closed = true;
    attempt++;
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    cleanupSource();
  };
  const resume = (event: PageTransitionEvent) => {
    if (!event.persisted || !closed) return;
    closed = false;
    connect();
  };
  connect();
  document.addEventListener("visibilitychange", flush);
  window.addEventListener("beforeunload", flush);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", resume);
  return () => {
    document.removeEventListener("visibilitychange", flush);
    window.removeEventListener("beforeunload", flush);
    window.removeEventListener("pagehide", suspend);
    window.removeEventListener("pageshow", resume);
    suspend();
  };
}
