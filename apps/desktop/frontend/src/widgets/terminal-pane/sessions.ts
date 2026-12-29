import { api } from "../../shared/api/client";
import { reportError } from "../../shared/api/activity";

const opening = new Map<string, Promise<unknown>>();
const closed = new WeakSet<Promise<unknown>>();

const unknownTerminal = (error: unknown) => String(error).includes("Unknown terminal");

export function openTerminal(params: { id: string; workspaceId: string; cwd?: string; title?: string }) {
  const { id } = params;
  const previous = opening.get(id);
  if (previous) closed.delete(previous);
  const request: Promise<unknown> = api("pty/open", params).finally(() => {
    if (opening.get(id) === request) opening.delete(id);
  });
  opening.set(id, request);
  return request;
}

export async function closeTerminal(id: string) {
  const pending = opening.get(id);
  try {
    await api("pty/close", { id });
  } catch (error) {
    if (!unknownTerminal(error)) throw error;
  }
  if (!pending) return;
  closed.add(pending);
  void pending
    .then(() => (closed.has(pending) ? api("pty/close", { id }) : undefined), () => undefined)
    .catch((error) => {
      if (!unknownTerminal(error)) reportError(error);
    });
}
