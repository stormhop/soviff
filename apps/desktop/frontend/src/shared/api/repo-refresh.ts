export type RepoChange = {
  repo: string;
  headChanged: boolean;
  gitStateChanged: boolean;
};

const refreshDelay = 1000;

export function createRepoRefresher(refresh: (change: RepoChange) => Promise<unknown>) {
  const pending = new Map<string, RepoChange>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const running = new Set<string>();
  let disposed = false;

  function arm(repo: string, delay: number) {
    timers.set(repo, setTimeout(() => void run(repo), delay));
  }

  async function run(repo: string) {
    timers.delete(repo);
    const change = pending.get(repo);
    if (!change) return;
    pending.delete(repo);
    running.add(repo);
    const started = performance.now();
    try {
      await refresh(change);
    } catch {
    } finally {
      running.delete(repo);
      if (!disposed && pending.has(repo)) arm(repo, Math.max(refreshDelay, 2 * (performance.now() - started)));
    }
  }

  return {
    schedule(change: RepoChange) {
      if (disposed) return;
      const previous = pending.get(change.repo);
      pending.set(change.repo, {
        repo: change.repo,
        headChanged: change.headChanged || !!previous?.headChanged,
        gitStateChanged: change.gitStateChanged || !!previous?.gitStateChanged,
      });
      if (!running.has(change.repo) && !timers.has(change.repo)) arm(change.repo, refreshDelay);
    },
    dispose() {
      disposed = true;
      timers.forEach(clearTimeout);
      timers.clear();
      pending.clear();
    },
  };
}
