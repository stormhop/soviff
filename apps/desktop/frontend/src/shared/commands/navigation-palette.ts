import { create } from "zustand";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";

type Mode = "jump" | "quick" | null;
export const useNavigationPalette = create<{ mode: Mode }>(() => ({
  mode: null,
}));
export function toggleNavigationPalette(mode: Mode) {
  useWorkspaceStore.getState().setPaletteOpen(false);
  useNavigationPalette.setState((s) => ({
    mode: s.mode === mode ? null : mode,
  }));
}
