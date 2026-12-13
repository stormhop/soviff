const idleLifetime = 60_000;
const releaseGrace = 300;

export function modelPool<T extends { dispose(): void }>(
  create: (key: string) => T,
  maxIdle = 24,
) {
  const idle = new Map<string, () => void>();
  const entries = new Map<
    string,
    { model: T; refs: number; timer?: ReturnType<typeof setTimeout> }
  >();
  return {
    acquire(key: string) {
      let entry = entries.get(key);
      if (!entry) {
        entry = { model: create(key), refs: 0 };
        entries.set(key, entry);
      }
      clearTimeout(entry.timer);
      idle.delete(key);
      entry.refs++;
      const held = entry;
      let released = false;
      return {
        model: entry.model,
        release() {
          if (released) return;
          released = true;
          if (--held.refs !== 0) return;
          const evict = () => {
            clearTimeout(held.timer);
            idle.delete(key);
            entries.delete(key);
            held.model.dispose();
          };
          held.timer = setTimeout(() => {
            idle.set(key, evict);
            held.timer = setTimeout(evict, idleLifetime - releaseGrace);
            if (idle.size > maxIdle) idle.values().next().value?.();
          }, releaseGrace);
        },
      };
    },
  };
}
