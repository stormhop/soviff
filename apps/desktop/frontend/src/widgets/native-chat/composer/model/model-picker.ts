import { useEffect, useMemo, useRef } from "react";
import { isAntigravity, type Provider } from "../../../../entities/provider/model/types";
import type { ModelsResponse } from "../../../../shared/api/query-client";

function compareVersions(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function olderCodexModels(models: string[]) {
  const versions = new Map<string, { prefix: string; family: string; version: number[] }>();
  const newestFamily = new Map<string, number[]>();
  const newestMajor = new Map<string, number>();
  for (const id of models) {
    const match = /^([a-z]+)-(\d+(?:\.\d+)*)(?:-([a-z][a-z0-9-]*))?$/.exec(id);
    if (!match) continue;
    const prefix = match[1];
    const family = prefix + ":" + (match[3] ?? "");
    const version = match[2].split(".").map(Number);
    versions.set(id, { prefix, family, version });
    if (compareVersions(version, newestFamily.get(family) ?? []) > 0) newestFamily.set(family, version);
    newestMajor.set(prefix, Math.max(newestMajor.get(prefix) ?? 0, version[0]));
  }
  return models.filter((id) => {
    const model = versions.get(id);
    return model && (
      model.version[0] !== newestMajor.get(model.prefix) ||
      compareVersions(model.version, newestFamily.get(model.family) ?? []) < 0
    );
  });
}

function claudeFamily(id: string) {
  const versioned = /^claude-([a-z]+)-\d[\d-]*(\[1m\])?$/.exec(id);
  return versioned ? versioned[1] + (versioned[2] ?? "") : "";
}

export function modelPickerModels(models: string[], kind?: string, catalog?: ModelsResponse) {
  const older = new Set(kind === "codex" ? olderCodexModels(models) : kind === "fake" ? models.slice(4) : []);
  const hidden = new Set<string>();
  if (kind === "claude") {
    const families = new Set(models.map(claudeFamily).filter(Boolean));
    const options = catalog?.modelOptions;
    for (const id of models) {
      const resolved = options?.[id]?.resolvedModel;
      if (resolved && resolved !== id) {
        if (options?.[resolved]?.resolvedModel !== resolved) continue;
        if (claudeFamily(resolved) === id) hidden.add(id);
        else older.add(id);
      } else if (families.has(id)) {
        older.add(id);
      }
    }
  }
  if (catalog?.defaultModel) {
    older.delete(catalog.defaultModel);
    hidden.delete(catalog.defaultModel);
  }
  return { older, hidden };
}

const emptyModels: string[] = [];

export function usePickerModels(
  provider: Provider | undefined,
  catalog: ModelsResponse | undefined,
  model: string,
  open: boolean,
  loading: boolean,
  refresh: () => void,
) {
  const refreshed = useRef(false);
  const partial = provider?.ready && catalog?.partialModels && !catalog.signInRequired;
  useEffect(() => {
    if (!open) refreshed.current = false;
    else if (partial && !loading && !refreshed.current) {
      refreshed.current = true;
      refresh();
    }
  }, [open, partial, loading, refresh]);

  const listed = catalog?.models ?? emptyModels;
  const pending = loading && (!listed.length || Boolean(provider && isAntigravity(provider) && catalog?.signInRequired));
  const models = useMemo(() => {
    if (pending) return emptyModels;
    return provider?.kind !== "codex" && model && !listed.includes(model) ? [model, ...listed] : listed;
  }, [listed, model, pending, provider?.kind]);
  const groups = useMemo(
    () => modelPickerModels(models, provider?.kind, catalog),
    [models, provider?.kind, catalog],
  );
  const saved = provider?.kind === "codex" && models.length > 0 &&
    Boolean(catalog?.cachedModels || catalog?.signInRequired || !provider.ready);
  return { models, pending, saved, ...groups };
}

function normalizeModelSearch(text: string) {
  return text.toLowerCase().replace(/(\d)[\s\-_/.:]+(?=\d)/g, "$1\u0001").replace(/[\s\-_/.:]+/g, "");
}

export function modelSearchTerms(query: string) {
  return query.split(/\s+/).map(normalizeModelSearch).filter(Boolean);
}

export function modelSearchMatches(terms: string[], fields: string[]) {
  const text = normalizeModelSearch(fields.join("\u0000"));
  return terms.every((term) => text.includes(term));
}
