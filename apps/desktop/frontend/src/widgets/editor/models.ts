export function modelPool<T extends { dispose(): void }>(
  create: (key: string) => T,
) {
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
      entry.refs++;
      const held = entry;
      let released = false;
      return {
        model: entry.model,
        release() {
          if (released) return;
          released = true;
          if (--held.refs === 0)
            held.timer = setTimeout(() => {
              held.model.dispose();
              entries.delete(key);
            }, 60000);
        },
      };
    },
  };
}
