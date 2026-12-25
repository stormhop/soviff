import { create } from "zustand";
import { version as sourceVersion } from "../../../package.json";
import type { Language } from "../../shared/i18n/language";

export const WHATS_NEW_KEY = "soviff:whats-new";

const files = import.meta.glob("./whats-new/*.md", { query: "?raw", import: "default" }) as Record<string, () => Promise<string>>;

export function loadWhatsNew(language: Language, version = sourceVersion): Promise<string> {
  const load = files[`./whats-new/${version}.${language}.md`];
  return load ? load() : Promise.reject(new Error("No release notes for " + version));
}

export const useWhatsNew = create<{ open: boolean }>(() => ({ open: false }));

export const setWhatsNewOpen = (open: boolean) => useWhatsNew.setState({ open });

export function announceVersion(version: string, returning: boolean) {
  if (version !== sourceVersion) return false;
  try {
    const seen = localStorage.getItem(WHATS_NEW_KEY);
    if (seen === version) return false;
    localStorage.setItem(WHATS_NEW_KEY, version);
    if (!seen && !returning) return false;
    setWhatsNewOpen(true);
    return true;
  } catch {
    return false;
  }
}
