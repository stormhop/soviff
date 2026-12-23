import { api } from "../api/client";

export const repositoryUrl = "https://github.com/stormhop/soviff";
export const releasesUrl = repositoryUrl + "/releases";

const platforms: Record<string, string> = {
  "darwin/arm64": "macOS (Apple Silicon)",
  "darwin/amd64": "macOS (Intel)",
  "windows/amd64": "Windows 11 preview (x64)",
  "windows/arm64": "Windows 11 preview (ARM64)",
};

export function problemReportUrl(info?: { version: string; os: string; arch: string }) {
  const params = new URLSearchParams({ template: "bug_report.yml" });
  if (info) {
    params.set("version", info.version);
    const platform = platforms[info.os + "/" + info.arch];
    if (platform) params.set("platform", platform);
  }
  return repositoryUrl + "/issues/new?" + params;
}

export function describeError(error: unknown) {
  if (!(error instanceof Error)) return String(error);
  const title = error.name + ": " + error.message;
  return error.stack?.includes(error.message) ? error.stack : [title, error.stack].filter(Boolean).join("\n");
}

export function logError(text: string) {
  void api("app/log-error", { text: text.slice(0, 8000) }, undefined, true).catch(() => {});
}

function ignored(error: unknown) {
  return (error instanceof Error && error.name === "AbortError") || String(error).includes("ResizeObserver loop");
}

export function initErrorLog() {
  window.addEventListener("error", (event) => {
    const error = event.error ?? event.message;
    if (error && !ignored(error)) logError(describeError(error));
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (!ignored(event.reason)) logError(describeError(event.reason));
  });
}
