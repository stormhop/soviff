import type { Provider } from "./types";

type CachedModelCatalog = { models: string[]; loadedAt: number };

const catalog = new Map<string, CachedModelCatalog>();
const revisions = new Map<string, number>();
const modelCatalogTTL = 5 * 60 * 1000;

export function modelCatalogKey(provider: Provider) {
  return JSON.stringify([provider.id, provider.kind, provider.binary, provider.baseURL, provider.keyEnv, revisions.get(provider.id) || 0]);
}

export function readModelCatalog(key: string) {
  const entry = catalog.get(key);
  return entry && Date.now() - entry.loadedAt < modelCatalogTTL
    ? entry
    : undefined;
}

export function writeModelCatalog(key: string, models: string[]) {
  catalog.set(key, { models, loadedAt: Date.now() });
}

export function clearModelCatalog(providerID: string) {
  revisions.set(providerID, (revisions.get(providerID) || 0) + 1);
  for (const key of catalog.keys()) {
    if (JSON.parse(key)[0] === providerID) catalog.delete(key);
  }
}
