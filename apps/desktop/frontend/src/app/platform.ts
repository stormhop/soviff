import { formatShortcut } from "../shared/commands/registry";
export type OsPlatform = "mac" | "win" | "linux";

const platformSource =
  typeof navigator !== "undefined"
    ? `${navigator.platform || ""} ${navigator.userAgent || ""}`
    : "";

export const osPlatform: OsPlatform = /Mac|iPhone|iPad|iPod/i.test(
  platformSource,
)
  ? "mac"
  : /Win/i.test(platformSource)
    ? "win"
    : "linux";

const isMac = osPlatform === "mac";

export const nativeWindow =
  typeof location !== "undefined" &&
  typeof window !== "undefined" &&
  (location.hostname === "wails.localhost" ||
    location.protocol === "wails:" ||
    Boolean(
      (
        window as Window & {
          webkit?: { messageHandlers?: { external?: unknown } };
        }
      ).webkit?.messageHandlers?.external,
    ));

export function formatKeys(keys: string[]): string {
  return formatShortcut(keys, osPlatform);
}

export function initPlatform() {
  document.documentElement.classList.add(`platform-${osPlatform}`);
  document.documentElement.dataset.os = osPlatform;
  if (nativeWindow) {
    document.documentElement.classList.add("native-shell");
    const script = document.createElement("script");
    script.type = "module";
    script.src = "/wails/runtime.js";
    document.head.appendChild(script);
  }
}
