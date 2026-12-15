import { create } from "zustand";
import { usageProviderNames, type UsageWindow } from "../../shared/api/provider-usage";
import { quotaKey } from "./usage-format";

const pinKey = (id: string) => "hk-quota-window:" + id;

function readPins(): Record<string, string | null> {
  try {
    return Object.fromEntries(Object.keys(usageProviderNames).map((id) => [id, localStorage.getItem(pinKey(id))]));
  } catch {
    return {};
  }
}

export const useQuotaWindowPins = create(readPins);

export function pinQuotaWindow(id: string, quota?: UsageWindow) {
  const key = quota ? quotaKey(quota) : null;
  useQuotaWindowPins.setState({ [id]: key });
  try {
    if (key) localStorage.setItem(pinKey(id), key);
    else localStorage.removeItem(pinKey(id));
  } catch {}
}

export function getPinnedQuotaWindow(windows: UsageWindow[], pin: string | null | undefined) {
  return pin ? windows.find((window) => quotaKey(window) === pin) : undefined;
}
