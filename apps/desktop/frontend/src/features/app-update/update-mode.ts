export type UpdateMode = "manual" | "notify" | "install";

export const UPDATE_MODE_KEY = "soviff:update-mode";
export const UPDATE_READY_KEY = "soviff:update-ready";

export function loadUpdateMode(): UpdateMode {
  try {
    const mode = localStorage.getItem(UPDATE_MODE_KEY);
    if (mode === "manual" || mode === "notify" || mode === "install") {
      return mode;
    }
    return "notify";
  } catch {
    return "notify";
  }
}

export function saveUpdateMode(mode: UpdateMode): void {
  try {
    localStorage.setItem(UPDATE_MODE_KEY, mode);
  } catch {
    return;
  }
}

export function loadPendingRestartVersion(): string {
  try {
    return localStorage.getItem(UPDATE_READY_KEY) || "";
  } catch {
    return "";
  }
}

export function savePendingRestartVersion(version: string): void {
  try {
    if (version) localStorage.setItem(UPDATE_READY_KEY, version);
    else localStorage.removeItem(UPDATE_READY_KEY);
  } catch {
    return;
  }
}
