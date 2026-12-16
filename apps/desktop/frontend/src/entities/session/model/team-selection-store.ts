import { create } from "zustand";
import type { TurnSettings } from "./types";

export type TeamStart = {
  teamId: string;
  version: number;
  prompt: string;
  settings: TurnSettings;
  error?: string;
};

type TeamSelectionState = {
  pendingTeamId: string;
  setPendingTeamId: (id: string) => void;
  starts: Record<string, TeamStart>;
  begin: (key: string, start: TeamStart) => boolean;
  finish: (key: string, start: TeamStart, error?: string) => void;
};

export const useTeamSelectionStore = create<TeamSelectionState>((set, get) => ({
  pendingTeamId: "",
  setPendingTeamId: (pendingTeamId) => set({ pendingTeamId }),
  starts: {},
  begin: (key, start) => {
    const current = get().starts[key];
    if (current && !current.error) return false;
    set((state) => ({ starts: { ...state.starts, [key]: start } }));
    return true;
  },
  finish: (key, start, error) => {
    if (get().starts[key] !== start) return;
    const starts = { ...get().starts };
    if (error) starts[key] = { ...start, error };
    else delete starts[key];
    set({ starts });
  },
}));
