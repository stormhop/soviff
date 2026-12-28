import { msg } from "../i18n/use-translate";
import { useEffect, useMemo, useState } from "react";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { knownTheme } from "../lib/app-themes";
import { normalizeLanguage } from "./languages";
import type {
  CodeThemePair,
  HighlightLine,
  HighlightRequest,
  HighlightResponse,
} from "./types";

export { normalizeLanguage };

const MAX_CACHE = 600;
const MAX_CHARACTERS = 1_500_000;
let cacheCharacters = 0;
const cache = new Map<string, HighlightLine[]>();
const inflight = new Map<string, Promise<HighlightLine[]>>();

type PendingJob = {
  resolve: (lines: HighlightLine[]) => void;
  reject: (err: unknown) => void;
};

type WorkerSlot = {
  worker: Worker;
  pending: Map<number, PendingJob>;
};

let pool: WorkerSlot[] | null = null;
let poolFailed = false;
let nextRequestId = 1;
let nextSlot = 0;

function cacheKey(code: string, lang: string, themes: CodeThemePair): string {
  return `${themes.light}\0${themes.dark}\0${lang}\0${code}`;
}

function setCached(key: string, lines: HighlightLine[]): void {
  if (key.length > MAX_CHARACTERS) return;
  if (cache.delete(key)) cacheCharacters -= key.length;
  cache.set(key, lines);
  cacheCharacters += key.length;
  while (cache.size > MAX_CACHE || cacheCharacters > MAX_CHARACTERS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
    cacheCharacters -= oldest.length;
  }
}

function getPool(): WorkerSlot[] | null {
  if (poolFailed || typeof Worker === "undefined") return null;
  if (pool) return pool;
  try {
    const count =
      typeof navigator !== "undefined" &&
      navigator.hardwareConcurrency &&
      navigator.hardwareConcurrency <= 2
        ? 1
        : 2;
    const slots: WorkerSlot[] = [];
    for (let i = 0; i < count; i++) {
      const worker = new Worker(
        new URL("./highlight.worker.ts", import.meta.url),
        {
          type: "module",
        },
      );
      const pending = new Map<number, PendingJob>();
      worker.onmessage = (event: MessageEvent<HighlightResponse>) => {
        const msg = event.data;
        const job = pending.get(msg.id);
        if (!job) return;
        pending.delete(msg.id);
        if ("error" in msg) {
          job.reject(new Error(msg.error));
        } else {
          job.resolve(msg.lines);
        }
      };
      worker.onerror = () => {
        for (const job of pending.values()) {
          job.reject(new Error(msg("Highlight worker failed")));
        }
        pending.clear();
      };
      slots.push({ worker, pending });
    }
    pool = slots;
    return pool;
  } catch {
    poolFailed = true;
    return null;
  }
}

function plainLines(code: string): HighlightLine[] {
  return code.split("\n").map((line) => (line ? [{ content: line }] : []));
}

function runInWorker(code: string, lang: string, themes: CodeThemePair): Promise<HighlightLine[]> {
  const slots = getPool();
  if (!slots || slots.length === 0) {
    return Promise.resolve(plainLines(code));
  }
  const slot = slots[nextSlot % slots.length];
  nextSlot = (nextSlot + 1) % slots.length;
  const id = nextRequestId++;
  return new Promise<HighlightLine[]>((resolve, reject) => {
    slot.pending.set(id, { resolve, reject });
    const req: HighlightRequest = { id, code, lang, themes };
    slot.worker.postMessage(req);
  }).catch(() => plainLines(code));
}

function getCachedHighlight(
  code: string,
  rawLang: string,
  themes: CodeThemePair,
): HighlightLine[] | null {
  const lang = normalizeLanguage(rawLang);
  if (!code || lang === "text") return null;
  const key = cacheKey(code, lang, themes);
  const hit = cache.get(key);
  if (!hit) return null;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function highlightLines(
  code: string,
  rawLang: string,
  themes: CodeThemePair,
): Promise<HighlightLine[]> {
  const lang = normalizeLanguage(rawLang);
  if (!code) return Promise.resolve([[]]);
  if (lang === "text") {
    return Promise.resolve(
      code.split("\n").map((line) => (line ? [{ content: line }] : [])),
    );
  }
  const key = cacheKey(code, lang, themes);
  const hit = getCachedHighlight(code, lang, themes);
  if (hit) return Promise.resolve(hit);
  const existing = inflight.get(key);
  if (existing) return existing;
  const promise = runInWorker(code, lang, themes)
    .then((lines) => {
      setCached(key, lines);
      return lines;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, promise);
  return promise;
}

export function useHighlightedLines(
  code: string,
  rawLang: string,
): HighlightLine[] | null {
  const lang = normalizeLanguage(rawLang);
  const light = useSettingsStore((s) => knownTheme("light", s.settings.lightTheme));
  const dark = useSettingsStore((s) => knownTheme("dark", s.settings.darkTheme));
  const themes = useMemo(() => ({ light, dark }), [light, dark]);
  const key = cacheKey(code, lang, themes);
  const cached = getCachedHighlight(code, lang, themes);
  const [state, setState] = useState<{
    key: string;
    lang: string;
    code: string;
    lines: HighlightLine[];
  } | null>(() => (cached ? { key, lang, code, lines: cached } : null));

  useEffect(() => {
    if (!code || lang === "text") {
      setState(null);
      return;
    }
    const hit = getCachedHighlight(code, lang, themes);
    if (hit) {
      setState((prev) =>
        prev?.key === key ? prev : { key, lang, code, lines: hit },
      );
      return;
    }
    let cancelled = false;
    void highlightLines(code, lang, themes).then((lines) => {
      if (!cancelled) {
        setState({ key, lang, code, lines });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [key, code, lang, themes]);

  if (!code || lang === "text") return null;
  if (cached) return cached;
  if (!state) return null;
  if (state.key === key) return state.lines;
  if (state.lang === lang && code.startsWith(state.code)) return state.lines;
  return null;
}
