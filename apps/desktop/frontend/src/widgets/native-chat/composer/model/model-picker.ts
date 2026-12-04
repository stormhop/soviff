import type { Provider } from "../../../../entities/provider/model/types";

export type ModelPickerEntry = { provider: Provider; id: string };

function cmpVersion(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function currentCodexModels(models: string[], defaultModel?: string) {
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
    if (cmpVersion(version, newestFamily.get(family) ?? []) > 0) newestFamily.set(family, version);
    newestMajor.set(prefix, Math.max(newestMajor.get(prefix) ?? 0, version[0]));
  }
  if (!versions.size) return models.slice(0, 4);
  return models.filter((id) => {
    const v = versions.get(id);
    return (
      id === defaultModel ||
      !v ||
      (v.version[0] === newestMajor.get(v.prefix) &&
        cmpVersion(v.version, newestFamily.get(v.family) ?? []) === 0)
    );
  });
}

export function modelPickerModels(
  providers: Provider[],
  modelsByProvider: Record<string, string[]>,
  activeProviderId: string,
  defaultModel?: string,
) {
  const visibleProviders = providers;
  const activeProvider =
    visibleProviders.find((provider) => provider.id === activeProviderId) || visibleProviders[0];
  const activeModels = activeProvider
    ? (modelsByProvider[activeProvider.id] ?? (activeProvider.model ? [activeProvider.model] : []))
    : [];
  const featuredModels =
    activeProvider?.kind === "codex"
      ? currentCodexModels(activeModels, defaultModel)
      : activeModels.slice(0, 4);
  const featured = new Set(featuredModels);
  const allModels: ModelPickerEntry[] = visibleProviders.flatMap((provider) => {
    const models = modelsByProvider[provider.id] ?? (provider.model ? [provider.model] : []);
    return models.map((id) => ({ provider, id }));
  });
  const otherModels = allModels.filter(
    (entry) => entry.provider.id !== activeProvider?.id || !featured.has(entry.id),
  );
  return { visibleProviders, activeProvider, activeModels, featuredModels, allModels, otherModels };
}
