import { create } from "zustand";
import { version as sourceVersion } from "../../../package.json";
import { api } from "../../shared/api/client";
import { friendlyUpdateError } from "./update-errors";
import {
  loadPendingRestartVersion,
  loadUpdateMode,
  savePendingRestartVersion,
  saveUpdateMode,
  type UpdateMode,
} from "./update-mode";

export interface AppInfo {
  version: string;
  os: string;
  arch: string;
  packaged: boolean;
  customFrame?: boolean;
}

export interface UpdateInfo {
  version: string;
  releaseNotes: string;
  localizedNotes?: Record<string, string>;
  publishedAt: string;
  downloadUrl: string;
  assetName: string;
  sha256: string;
  signatureUrl: string;
  manualInstallUrl: string;
}

interface UpdateCheckResult {
  info?: UpdateInfo | null;
  error?: string;
}

export type UpdateState =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "installing"
  | "ready"
  | "error";

interface AppUpdateStore {
  appInfo: AppInfo | null;
  mode: UpdateMode;
  state: UpdateState;
  info: UpdateInfo | null;
  error: string;
  dismissed: boolean;
  initialized: boolean;
  init: () => () => void;
  setMode: (mode: UpdateMode) => void;
  checkForUpdate: (silent?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
  restartForUpdate: () => Promise<void>;
  openManualDownload: (url?: string) => Promise<void>;
  dismissBanner: () => void;
}

export function isDevVersion(version?: string): boolean {
  const trimmed = (version || "").trim();
  return !trimmed || trimmed === "dev";
}

export function isBetaVersion(version?: string): boolean {
  return /^v?0\./.test((version || "").trim());
}

export function displayVersion(version?: string): string {
  return isDevVersion(version) ? sourceVersion + "-dev" : version!.trim();
}

export const useAppUpdateStore = create<AppUpdateStore>((set, get) => ({
  appInfo: null,
  mode: loadUpdateMode(),
  state: "idle",
  info: null,
  error: "",
  dismissed: false,
  initialized: false,

  init: () => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (get().initialized) return () => {};
    set({ initialized: true });

    void api<AppInfo>("app/info")
      .then((appInfo) => {
        if (cancelled) return;
        set({ appInfo });
        const pending = loadPendingRestartVersion();
        if (pending && pending !== appInfo.version) {
          set({
            state: "ready",
            info: {
              version: pending,
              releaseNotes: "",
              publishedAt: "",
              downloadUrl: "",
              assetName: "",
              sha256: "",
              signatureUrl: "",
              manualInstallUrl: "",
            },
            dismissed: false,
          });
          return;
        }
        if (pending && pending === appInfo.version) {
          savePendingRestartVersion("");
        }
        if (!isDevVersion(appInfo.version) && get().mode !== "manual") {
          timer = setTimeout(() => {
            timer = null;
            if (cancelled || get().mode === "manual") return;
            void get().checkForUpdate(true);
          }, 4000);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  },

  setMode: (mode) => {
    saveUpdateMode(mode);
    set({ mode });
    const { state, info, appInfo } = get();
    if (
      mode === "install" &&
      state === "available" &&
      info &&
      !info.manualInstallUrl &&
      !isDevVersion(appInfo?.version)
    ) {
      void get().installUpdate();
    }
  },

  checkForUpdate: async (silent = false) => {
    const { appInfo, state } = get();
    if (isDevVersion(appInfo?.version) || state === "installing") return;
    if (!silent) {
      set({ state: "checking", error: "" });
    }
    try {
      const result = await api<UpdateCheckResult>("app/update/check");
      if (result.error) {
        if (!silent) {
          set({
            state: "error",
            error: friendlyUpdateError(result.error, "check for updates"),
          });
        }
        return;
      }
      if (result.info) {
        set({
          info: result.info,
          state: "available",
          error: "",
          dismissed: false,
        });
        if (get().mode === "install" && !result.info.manualInstallUrl) {
          await get().installUpdate();
        }
      } else {
        set({
          info: null,
          state: silent ? "idle" : "up-to-date",
          error: "",
        });
      }
    } catch (err) {
      if (!silent) {
        set({
          state: "error",
          error: friendlyUpdateError(err, "check for updates"),
        });
      }
    }
  },

  installUpdate: async () => {
    const { appInfo, info, state } = get();
    if (isDevVersion(appInfo?.version) || !info || info.manualInstallUrl || state === "installing") {
      return;
    }
    set({ state: "installing", error: "", dismissed: false });
    try {
      const result = await api<{ error?: string }>("app/update/apply", { update: info });
      if (result.error) {
        set({
          state: "error",
          error: friendlyUpdateError(result.error, "install the update"),
        });
      } else {
        savePendingRestartVersion(info.version);
        set({ state: "ready", error: "", dismissed: false });
      }
    } catch (err) {
      set({
        state: "error",
        error: friendlyUpdateError(err, "install the update"),
      });
    }
  },

  restartForUpdate: async () => {
    savePendingRestartVersion("");
    try {
      await api("app/restart");
    } catch (err) {
      set({
        state: "error",
        error: friendlyUpdateError(err, "restart Soviff"),
      });
    }
  },

  openManualDownload: async (overrideUrl) => {
    const target = overrideUrl || get().info?.manualInstallUrl;
    if (!target) return;
    try {
      const result = await api<{ opened?: boolean }>("app/open-url", { url: target });
      if (!result.opened) {
        window.open(target, "_blank", "noopener,noreferrer");
      }
    } catch {
      window.open(target, "_blank", "noopener,noreferrer");
    }
  },

  dismissBanner: () => set({ dismissed: true }),
}));
