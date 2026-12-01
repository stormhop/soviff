export async function api<T>(
  method: string,
  body: object = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const text = await response.text();
  if (response.status === 404 && text.trim() === "404 page not found") {
    throw new Error("The running version of Hunklo does not have this API. Reopen the updated app, or restart make dev.");
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(text || `HTTP ${response.status}`);
  }
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

export function isKeylessProvider(provider: { kind: string; baseURL: string }) {
  if (provider.kind !== "openai-compatible") return false;
  try {
    const host = new URL(provider.baseURL).hostname.replace(/\.$/, "");
    return ["localhost", "127.0.0.1", "[::1]"].includes(host);
  } catch {
    return false;
  }
}
