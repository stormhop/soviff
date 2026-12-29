import { msg } from "../i18n/use-translate";
let page = new AbortController();
let lastNavigation = 0;
if (typeof window !== "undefined") {
  const suspend = () => page.abort();
  window.addEventListener("beforeunload", suspend);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", () => {
    if (page.signal.aborted) page = new AbortController();
  });
}

export async function api<T>(
  method: string,
  body: object = {},
  signal?: AbortSignal,
  keepalive = false,
): Promise<T> {
  if (!keepalive && typeof window !== "undefined") {
    page.signal.throwIfAborted();
    if (signal) signal = AbortSignal.any([page.signal, signal]);
  }
  if (method === "project/open" || method === "status") {
    lastNavigation = Math.max(lastNavigation + 1, Math.floor((performance.timeOrigin + performance.now()) * 1000));
    body = { ...body, navigation: lastNavigation };
  }
  const response = await fetch(`/api/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
    keepalive,
  });
  const text = await response.text();
  if (response.status === 404 && text.trim() === "404 page not found") {
    throw new Error(msg("The running version of Soviff does not have this API. Reopen the updated app, or restart make dev."));
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(text || msg("HTTP {{v0}}", { v0: response.status }));
  }
  if (!response.ok) {
    const error = new Error(data.error ? msg(data.error) : msg("Request failed"));
    throw Object.assign(error, {
      ...(typeof data.error === "string" && { source: data.error }),
      ...(typeof data.code === "string" && { code: data.code }),
    });
  }
  return data;
}
