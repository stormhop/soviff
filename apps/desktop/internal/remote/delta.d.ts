export function appendItemDelta(
  item: { kind: string; payload?: unknown },
  data: { delta: string },
): { payload: Record<string, unknown>; prev: string };
