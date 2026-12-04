import { useState } from "react";

export function usePanelMemory<T extends string | string[]>(name: string, workspace: string, initial: T) {
  const key = "hunklo.scm." + name + "." + workspace;
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "null");
      if (
        typeof initial === "string"
          ? typeof stored === "string"
          : Array.isArray(stored) && stored.every((item) => typeof item === "string")
      )
        return stored;
    } catch {}
    return initial;
  });
  const update = (next: T) => {
    try {
      if (next.length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {}
    setValue(next);
  };
  return [value, update] as const;
}
