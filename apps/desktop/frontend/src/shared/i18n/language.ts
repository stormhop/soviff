import { useSyncExternalStore } from "react";

export type Language = "en" | "ru";
export type LanguagePreference = Language | "system";

export function resolveLanguage(preference: string | null, languages: readonly string[]): Language {
  if (preference === "en" || preference === "ru") return preference;
  for (const tag of languages) {
    const base = tag.toLowerCase().split(/[-_]/)[0];
    if (base === "en" || base === "ru") return base;
  }
  return "en";
}

const storageKey = "soviff.uiLanguage";
const listeners = new Set<() => void>();
let preference = typeof window === "undefined" ? "system" : window.localStorage.getItem(storageKey);

function readLanguage() {
  const languages = typeof navigator === "undefined"
    ? []
    : navigator.languages?.length ? navigator.languages : [navigator.language];
  return resolveLanguage(preference, languages);
}

let language = readLanguage();

export function currentLanguage() {
  return language;
}

function refreshLanguage() {
  const next = readLanguage();
  document.documentElement.lang = next;
  if (language === next) return;
  language = next;
  listeners.forEach((listener) => listener());
}

if (typeof window !== "undefined") {
  refreshLanguage();
  window.addEventListener("languagechange", refreshLanguage);
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) {
      preference = window.localStorage.getItem(storageKey);
      refreshLanguage();
    }
  });
}

export function setLanguagePreference(value: LanguagePreference) {
  preference = value;
  window.localStorage.setItem(storageKey, value);
  refreshLanguage();
}

export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLanguage() {
  return useSyncExternalStore(subscribeLanguage, currentLanguage, currentLanguage);
}
