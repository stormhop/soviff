export const nativeWindow =
  location.hostname === "wails.localhost" ||
  location.protocol === "wails:" ||
  Boolean(
    (
      window as Window & {
        webkit?: { messageHandlers?: { external?: unknown } };
      }
    ).webkit?.messageHandlers?.external,
  );

export function initPlatform() {
  const platformSource = `${navigator.platform || ""} ${navigator.userAgent || ""}`;
  const osPlatform = /Mac|iPhone|iPad|iPod/i.test(platformSource)
    ? "mac"
    : /Win/i.test(platformSource)
      ? "win"
      : "linux";
  document.documentElement.classList.add(`platform-${osPlatform}`);
  if (nativeWindow) {
    document.documentElement.classList.add("native-shell");
    const script = document.createElement("script");
    script.type = "module";
    script.src = "/wails/runtime.js";
    document.head.appendChild(script);
  }
}
