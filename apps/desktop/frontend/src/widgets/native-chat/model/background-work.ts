import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import type { CommandPayload, Item, SubagentPayload } from "../../../entities/session/model/types";

export type BackgroundWork = {
  id: string;
  kind: "subagent" | "command";
  title: string;
  detail: string;
  taskId?: string;
  needsYou: boolean;
  background: boolean;
  startedAt?: string;
  quietSince?: string;
};

function validStart(value?: string): string | undefined {
  if (!value) return undefined;
  const ts = Date.parse(value);
  return Number.isFinite(ts) && ts > Date.UTC(2020, 0, 1) ? value : undefined;
}

export function backgroundWorkFromItem(item: Item | undefined): BackgroundWork | null {
  if (!item || item.preview || item.status !== "in_progress") return null;
  if (item.kind === "subagent") {
    const p = (item.payload || {}) as SubagentPayload;
    const last = p.steps?.length ? p.steps[p.steps.length - 1] : undefined;
    return {
      id: item.id,
      kind: "subagent",
      title: p.name || p.tool || "",
      detail: last?.title || p.label || "",
      taskId: p.taskId,
      needsYou: !!p.needsYou,
      background: !!p.background,
      startedAt: validStart(p.startedAt),
      quietSince: p.needsYou ? undefined : validStart(p.lastActivityAt),
    };
  }
  if (item.kind === "command") {
    const p = (item.payload || {}) as CommandPayload;
    if (!p.background) return null;
    return {
      id: item.id,
      kind: "command",
      title: p.command || "",
      detail: "",
      taskId: p.taskId,
      needsYou: false,
      background: true,
      startedAt: validStart(item.createdAt),
    };
  }
  return null;
}

function isBackgroundItem(item: Item | undefined): item is Item {
  if (!item || item.preview || item.status !== "in_progress") return false;
  if (item.kind === "subagent") return true;
  return item.kind === "command" && !!(item.payload as CommandPayload | undefined)?.background;
}

export function useBackgroundWork(threadId: string): BackgroundWork[] {
  const ids = useThreadsStore(s => s.itemIdsByThread[threadId]);
  const active = useMemo(() => {
    const { itemsById } = useThreadsStore.getState();
    return (ids ?? []).filter(id => isBackgroundItem(itemsById[id]));
  }, [ids]);
  const items = useThreadsStore(useShallow(s => active.map(id => s.itemsById[id]).filter(isBackgroundItem)));
  return useMemo(
    () => items.map(backgroundWorkFromItem).filter((w): w is BackgroundWork => w !== null),
    [items],
  );
}
