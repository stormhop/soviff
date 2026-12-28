import { useLayoutEffect, useRef, type ReactNode } from "react";
import { JiraProgress } from "./jira/JiraLoading";

export function useListTransition(key: string, fetching: boolean) {
  const ready = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!fetching) ready.current = key;
    else if (ready.current !== key) ready.current = null;
  }, [key, fetching]);
  return fetching && ready.current !== key;
}

export function TaskResults({
  busy,
  stale,
  children,
}: {
  busy: boolean;
  stale: boolean;
  children: ReactNode;
}) {
  return (
    <div className="task-results" aria-busy={busy}>
      <JiraProgress active={busy} />
      <div className="gl-body" data-stale={stale || undefined} inert={stale}>
        {children}
      </div>
    </div>
  );
}
