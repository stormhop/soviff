import { useLayoutEffect } from "react";
import { create } from "zustand";

type Navigation = {
  path?: string;
  reveal: (path: string) => boolean;
};

export const useCombinedNavigation = create<Record<string, Navigation>>(() => ({}));

export function useRegisterCombinedNavigation(id: string, reveal: Navigation["reveal"], path?: string) {
  useLayoutEffect(() => {
    useCombinedNavigation.setState({ [id]: { reveal, path } });
  }, [id, reveal, path]);
  useLayoutEffect(
    () => () => {
      const entries = { ...useCombinedNavigation.getState() };
      delete entries[id];
      useCombinedNavigation.setState(entries, true);
    },
    [id],
  );
}
