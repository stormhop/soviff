export async function api<T>(
  method: string,
  body: object = {},
  signal?: AbortSignal,
  keepalive = false,
): Promise<T> {
  const response = await fetch(`/api/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
    keepalive,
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
