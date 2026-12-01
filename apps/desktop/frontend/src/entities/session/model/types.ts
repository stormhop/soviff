import { isCLIProvider, type Provider } from "../../provider/model/types";
import type { ThreadStatus as DotStatus } from "../../../shared/ui/Primitives";
import type {
  Approval,
  Checkpoint,
  Event,
  Item,
  ItemDeltaEventData,
  QueuedMessage,
  Thread,
  ThreadSnapshot,
  ThreadStatusEventData,
  Turn,
  Usage,
} from "./generated";

export * from "./generated";

export type ProjectEntry = {
  path: string;
  name: string;
  branch?: string;
  dirty?: number;
};

export function mapSessionStatus(status: string): DotStatus {
  if (status === "running" || status === "starting") return "running";
  if (status === "waiting_approval" || status === "approval" || status === "paused") return "approval";
  if (status === "failed" || status === "error") return "error";
  if (status === "completed" || status === "done") return "done";
  return "idle";
}

export function formatRelativeTime(iso: string): string {
  if (!iso) return "";
  const ms = Date.now() - Date.parse(iso);
  if (Number.isNaN(ms) || ms < 60_000) return "now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export function sortThreads(list: Thread[]): Thread[] {
  return [...list].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

export function applyThreadListEvent(list: Thread[], ev: Event, repoFilter?: string): Thread[] {
  if (ev.type === "thread.created") {
    const t = ev.data as Thread | undefined;
    if (!t || !t.id || t.archived) return list;
    if (repoFilter && t.repo !== repoFilter) return list;
    return sortThreads([t, ...list.filter((item) => item.id !== t.id)]);
  }
  if (ev.type === "thread.updated") {
    const t = ev.data as Thread | undefined;
    if (!t || !t.id) return list;
    if (t.archived) return list.filter((item) => item.id !== t.id);
    if (repoFilter && t.repo !== repoFilter) return list;
    const exists = list.some((item) => item.id === t.id);
    const next = exists ? list.map((item) => (item.id === t.id ? t : item)) : [t, ...list];
    return sortThreads(next);
  }
  if (ev.type === "thread.status" && ev.threadId) {
    const data = ev.data as ThreadStatusEventData | undefined;
    if (!data?.status) return list;
    let changed = false;
    const next = list.map((item) => {
      if (item.id !== ev.threadId) return item;
      changed = true;
      return { ...item, status: data.status, updatedAt: ev.time || item.updatedAt };
    });
    return changed ? sortThreads(next) : list;
  }
  if (ev.type === "thread.deleted" && ev.threadId) {
    return list.filter((item) => item.id !== ev.threadId);
  }
  return list;
}

export function applyThreadEvent(snap: ThreadSnapshot, ev: Event): ThreadSnapshot {
  if (!ev.threadId || ev.threadId !== snap.thread.id) return snap;
  if (ev.seq && ev.seq <= snap.seq) return snap;
  const seq = ev.seq ? Math.max(snap.seq, ev.seq) : snap.seq;

  switch (ev.type) {
    case "thread.updated": {
      const next = ev.data as Thread | undefined;
      if (!next) return { ...snap, seq };
      const from = ev.turnId && snap.turns.find(t => t.id === ev.turnId);
      const turns = from ? snap.turns.map(t => t.index >= from.index ? { ...t, status: "reverted" } : t) : snap.turns;
      return { ...snap, thread: next, turns, seq };
    }
    case "thread.status": {
      const data = ev.data as ThreadStatusEventData | undefined;
      if (!data?.status) return { ...snap, seq };
      return {
        ...snap,
        thread: { ...snap.thread, status: data.status, updatedAt: ev.time || snap.thread.updatedAt },
        seq,
      };
    }
    case "turn.started":
    case "turn.completed": {
      const turn = ev.data as Turn | undefined;
      if (!turn?.id) return { ...snap, seq };
      const exists = snap.turns.some((t) => t.id === turn.id);
      const turns = exists
        ? snap.turns.map((t) => (t.id === turn.id ? turn : t))
        : [...snap.turns, turn];
      return { ...snap, turns, seq };
    }
    case "item.started":
    case "item.completed": {
      const item = ev.data as Item | undefined;
      if (!item?.id) return { ...snap, seq };
      const exists = snap.items.some((it) => it.id === item.id);
      const items = exists
        ? snap.items.map((it) => (it.id === item.id ? item : it))
        : [...snap.items, item];
      return {
        ...snap,
        thread: { ...snap.thread, updatedAt: ev.time || snap.thread.updatedAt },
        items,
        seq,
      };
    }
    case "item.delta": {
      const data = ev.data as ItemDeltaEventData | undefined;
      if (!ev.itemId || !data?.delta) return { ...snap, seq };
      const items = snap.items.map((it) => {
        if (it.id !== ev.itemId) return it;
        const payload = (it.payload && typeof it.payload === "object"
          ? { ...(it.payload as Record<string, unknown>) }
          : {}) as Record<string, unknown>;
        const field = it.kind === "command" ? "output" : "text";
        const prev = typeof payload[field] === "string" ? (payload[field] as string) : "";
        payload[field] = prev + data.delta;
        return { ...it, payload };
      });
      return { ...snap, items, seq };
    }
    case "usage.updated": {
      const usage = ev.data as Usage | undefined;
      if (!usage) return { ...snap, seq };
      return { ...snap, thread: { ...snap.thread, usage }, seq };
    }
    case "queue.updated": {
      const queue = Array.isArray(ev.data) ? (ev.data as QueuedMessage[]) : snap.queue;
      return { ...snap, queue, seq };
    }
    case "approval.requested":
    case "approval.resolved": {
      const app = ev.data as Approval | undefined;
      if (!app?.id) return { ...snap, seq };
      const exists = snap.approvals.some((a) => a.id === app.id);
      const approvals = exists
        ? snap.approvals.map((a) => (a.id === app.id ? app : a))
        : [...snap.approvals, app];
      return { ...snap, approvals, seq };
    }
    case "checkpoint.created": {
      const cp = ev.data as Checkpoint | undefined;
      if (!cp?.id) return { ...snap, seq };
      const exists = snap.checkpoints.some((c) => c.id === cp.id);
      const checkpoints = exists
        ? snap.checkpoints.map((c) => (c.id === cp.id ? cp : c))
        : [...snap.checkpoints, cp];
      return { ...snap, checkpoints, seq };
    }
    default:
      return { ...snap, seq };
  }
}

export type ProviderBrand =
  | "codex"
  | "openai"
  | "claude"
  | "anthropic"
  | "openrouter"
  | "ollama"
  | "gemini"
  | "deepseek"
  | "mistral"
  | "xai"
  | "groq"
  | "custom";

export function providerBadgeMeta(
  p: Pick<Provider, "id" | "name" | "kind"> & { baseURL?: string },
): {
  brand: ProviderBrand;
  mono: string;
  tint: string;
  kindLabel: string;
} {
  const id = p.id.toLowerCase();
  const name = p.name.toLowerCase();
  const url = (p.baseURL || "").toLowerCase();
  const isCli = isCLIProvider(p);
  const hay = `${id} ${name} ${url}`;

  if (p.kind === "claude" || id.includes("claude") || name.includes("claude")) {
    return { brand: "claude", mono: "CC", tint: "#d97757", kindLabel: isCli ? "CLI" : "API" };
  }
  if (p.kind === "anthropic" || hay.includes("anthropic")) {
    return { brand: "anthropic", mono: "AN", tint: "#c86b49", kindLabel: "API" };
  }
  if (p.kind === "codex" || id.includes("codex") || name.includes("codex")) {
    return { brand: "codex", mono: "CX", tint: "#2c2f36", kindLabel: "CLI" };
  }
  if (hay.includes("openrouter")) {
    return { brand: "openrouter", mono: "OR", tint: "#6366f1", kindLabel: "API" };
  }
  if (hay.includes("ollama") || url.includes("11434")) {
    return { brand: "ollama", mono: "OL", tint: "#23272a", kindLabel: "Local" };
  }
  if (hay.includes("gemini") || hay.includes("google") || hay.includes("generativelanguage")) {
    return { brand: "gemini", mono: "GM", tint: "#3b82f6", kindLabel: isCli ? "CLI" : "API" };
  }
  if (hay.includes("deepseek")) {
    return { brand: "deepseek", mono: "DS", tint: "#4d6bfe", kindLabel: "API" };
  }
  if (hay.includes("mistral")) {
    return { brand: "mistral", mono: "MS", tint: "#f97316", kindLabel: "API" };
  }
  if (hay.includes("x.ai") || hay.includes("grok") || id === "xai") {
    return { brand: "xai", mono: "XA", tint: "#222428", kindLabel: isCli ? "CLI" : "API" };
  }
  if (hay.includes("groq")) {
    return { brand: "groq", mono: "GQ", tint: "#f55036", kindLabel: "API" };
  }
  if (p.kind === "openai" || hay.includes("openai")) {
    return { brand: "openai", mono: "OA", tint: "#10a37f", kindLabel: "API" };
  }
  const letters = p.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("");
  return {
    brand: "custom",
    mono: letters || p.id.slice(0, 2).toUpperCase(),
    tint: isCli ? "#a98bfa" : "#5b8def",
    kindLabel: isCli ? "CLI" : "API",
  };
}

export function projectNameFromPath(path: string): string {
  const parts = path.replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] || path;
}
