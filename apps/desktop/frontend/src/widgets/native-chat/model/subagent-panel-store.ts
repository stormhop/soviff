import { create } from "zustand";

type SubagentPanelState = {
  openByThread: Record<string, string>;
  openSubagent: (threadId: string, itemId: string) => void;
  closeSubagent: (threadId: string) => void;
};

export const useSubagentPanelStore = create<SubagentPanelState>((set) => ({
  openByThread: {},
  openSubagent: (threadId, itemId) =>
    set((s) => ({ openByThread: { ...s.openByThread, [threadId]: itemId } })),
  closeSubagent: (threadId) =>
    set((s) => {
      if (!(threadId in s.openByThread)) return s;
      const next = { ...s.openByThread };
      delete next[threadId];
      return { openByThread: next };
    }),
}));
