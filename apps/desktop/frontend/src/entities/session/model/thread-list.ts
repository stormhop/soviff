import { useEffect, useMemo, useState } from "react";
import { shallow } from "zustand/shallow";
import { useThreadsStore } from "./threads-store";
import type { Thread } from "./types";

type ThreadMap = Record<string, Thread>;

function sameThreadList(before: ThreadMap, after: ThreadMap, now: number) {
  let moved: Thread | undefined;
  const ids = Object.keys(after);
  if (ids.length !== Object.keys(before).length) return false;
  for (const id of ids) {
    const prev = before[id];
    const next = after[id];
    if (prev === next) continue;
    if (!prev || !shallow({ ...prev, updatedAt: next.updatedAt, usage: next.usage }, next))
      return false;
    if (prev.updatedAt === next.updatedAt) continue;
    const age = now - Date.parse(prev.updatedAt);
    if (moved || next.updatedAt < prev.updatedAt || !Number.isFinite(age) || age >= 59500)
      return false;
    moved = prev;
  }
  if (!moved) return true;
  for (const id of ids) {
    const other = after[id];
    if (other.id !== moved.id && other.updatedAt >= moved.updatedAt &&
        other.updatedAt <= after[moved.id].updatedAt) return false;
  }
  return true;
}

export function createThreadListSelector(now: number) {
  let last: ThreadMap | undefined;
  let visible: ThreadMap;
  return ({ threadsById }: { threadsById: ThreadMap }) => {
    if (last !== threadsById) {
      if (!last || !sameThreadList(visible, threadsById, now)) visible = threadsById;
      last = threadsById;
    }
    return visible;
  };
}

export function useThreadList() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const select = useMemo(() => createThreadListSelector(now), [now]);
  const threads = useThreadsStore(select);
  return { threads, now };
}
