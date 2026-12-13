const editors = new Set<() => void>();
let frame = 0;

function mountNext() {
  const next = editors.values().next().value;
  if (next) {
    editors.delete(next);
    next();
  }
  frame = editors.size ? requestAnimationFrame(mountNext) : 0;
}

export function scheduleEditor(mount: () => void) {
  editors.add(mount);
  if (!frame) frame = requestAnimationFrame(mountNext);
  return () => {
    editors.delete(mount);
    if (!editors.size) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}

export function sectionQueue(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];

  return async function run<T>(signal: AbortSignal, visible: boolean, read: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (active >= limit) {
      await new Promise<void>((resolve, reject) => {
        const cancel = () => {
          waiting.splice(waiting.indexOf(start), 1);
          reject(signal.reason);
        };
        const start = () => {
          signal.removeEventListener("abort", cancel);
          resolve();
        };
        signal.addEventListener("abort", cancel, { once: true });
        if (visible) waiting.unshift(start);
        else waiting.push(start);
      });
    } else active++;
    try {
      signal.throwIfAborted();
      return await read();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
