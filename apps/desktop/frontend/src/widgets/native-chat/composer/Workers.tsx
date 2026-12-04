import { useState } from "react";
import { useWorkers, type Worker } from "../../../shared/api/orchestration";
import { VirtualizedList } from "../../../shared/ui/virtualized-list";
import "./workers.css";

export function Workers({
  threadId,
  open,
}: {
  threadId: string;
  open: (worker: Worker) => void;
}) {
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const query = useWorkers();
  const workers = query.data?.filter((w) => w.coordinator === threadId);
  if (!workers?.length) return null;
  return (
    <details className="orch-card orch-workers" open>
      <summary>
        Workers <span>{workers.length}</span>
      </summary>
      <div ref={setScroll} className="orch-worker-list">
        <VirtualizedList<Worker>
          scrollElement={scroll}
          rows={workers}
          getRowKey={(w) => w.id}
          estimateRowHeightPx={30}
          renderRow={(w) => (
            <button
              key={w.id}
              className="orch-worker"
              disabled={!w.threadId}
              onClick={() => open(w)}
            >
              <span>{w.title}</span>
              <small>
                {w.agent} · {w.status}
              </small>
            </button>
          )}
        />
      </div>
    </details>
  );
}
