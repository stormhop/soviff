import { useSyncExternalStore, type ReactNode } from "react";

type StatusSegment = {
  id: string;
  side: "left" | "right" | "end";
  order: number;
  render: () => ReactNode;
};

function registry<T extends { id: string }>() {
  let entries: T[] = [];
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  return {
    register(entry: T) {
      entries = [...entries.filter((item) => item.id !== entry.id), entry];
      notify();
      return () => {
        entries = entries.filter((item) => item !== entry);
        notify();
      };
    },
    useEntries: () => useSyncExternalStore(subscribe, () => entries),
  };
}

export const {
  register: registerStatusSegment,
  useEntries: useStatusSegments,
} = registry<StatusSegment>();
