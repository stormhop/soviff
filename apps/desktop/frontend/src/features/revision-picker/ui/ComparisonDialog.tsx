import { useEffect, useState } from "react";
import { ArrowRight, GitCommitHorizontal, GitCompareArrows, Search, X } from "lucide-react";
import { api } from "../../../shared/api/client";
import { WorkspaceDialog } from "../../../shared/ui/WorkspaceDialog";

export type Query = {
  repo: string;
  mode: string;
  base: string;
  head?: string;
};
type Commit = {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  date: string;
};
type History = { commits: Commit[]; refs: string[] };

export function shortRef(ref: string) {
  return /^[0-9a-f]{40,64}$/i.test(ref) ? ref.slice(0, 8) : ref;
}

export function ComparisonDialog({
  query,
  busy,
  error,
  apply,
  close,
}: {
  query: Query;
  busy: boolean;
  error: string;
  apply: (base: string, head: string) => void;
  close: () => void;
}) {
  const [history, setHistory] = useState<History | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [range, setRange] = useState(query.mode === "commit" && !!query.base);
  const [search, setSearch] = useState("");
  const [base, setBase] = useState(query.mode === "commit" ? query.base : "");
  const [head, setHead] = useState(
    query.mode === "commit" ? query.head || "HEAD" : "HEAD",
  );
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setHistoryError("");
    api<History>("history", { repo: query.repo })
      .then((result) => {
        if (current) setHistory(result);
      })
      .catch((e: Error) => {
        if (current) setHistoryError(e.message);
      });
    return () => {
      current = false;
    };
  }, [query.repo, attempt]);
  const filter = search.trim().toLowerCase();
  const commits = history?.commits.filter((c) =>
    [c.hash, c.subject, c.author].some((field) =>
      field.toLowerCase().includes(filter),
    ),
  );
  return (
    <WorkspaceDialog label="Git revisions" className="history-modal" onDismiss={() => { if (!busy) close(); }}>
      <div className="dialog-heading">
        <span className="dialog-icon"><GitCompareArrows size={21} /></span>
        <h2>Git revisions</h2>
        <button
          className="icon-button"
          aria-label="Close revisions"
          disabled={busy}
          onClick={close}
        >
          <X size={17} />
        </button>
      </div>
      <div className="history-tabs">
        <button
          className={!range ? "active" : ""}
          aria-pressed={!range}
          onClick={() => setRange(false)}
        >
          Recent commits
        </button>
        <button
          className={range ? "active" : ""}
          aria-pressed={range}
          onClick={() => setRange(true)}
        >
          Compare revisions
        </button>
      </div>
      {range ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (head.trim() && !busy) apply(base.trim(), head.trim());
          }}
        >
          <label>
            From
            <input
              list="git-refs"
              aria-label="From revision"
              autoFocus
              spellCheck={false}
              placeholder="First parent of target"
              value={base}
              onChange={(e) => setBase(e.target.value)}
            />
          </label>
          <label>
            To
            <input
              list="git-refs"
              aria-label="To revision"
              spellCheck={false}
              placeholder="Branch, tag or commit"
              value={head}
              onChange={(e) => setHead(e.target.value)}
            />
          </label>
          <datalist id="git-refs">
            {history?.refs.map((ref) => (
              <option key={ref} value={ref} />
            ))}
            {history?.commits.map((c) => (
              <option key={c.hash} value={c.hash}>
                {c.subject}
              </option>
            ))}
          </datalist>
          <button className="button primary" disabled={busy || !head.trim()}>
            Compare revisions <ArrowRight size={15} />
          </button>
        </form>
      ) : (
        <>
          <div className="filter">
            <Search size={15} />
            <input
              autoFocus
              aria-label="Find a commit"
              placeholder="Find by message, author or SHA…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="commit-list" aria-label="Recent commits">
            {commits?.map((c) => (
              <button
                key={c.hash}
                className="commit-item"
                disabled={busy}
                onClick={() => apply("", c.hash)}
              >
                <GitCommitHorizontal size={17} />
                <span>
                  <strong>{c.subject || "(No subject)"}</strong>
                  <small>
                    {c.author} · {new Date(c.date).toLocaleDateString()}
                  </small>
                </span>
                <code>{c.shortHash}</code>
              </button>
            ))}
            {!history && !historyError && (
              <div className="sidebar-empty">Loading history…</div>
            )}
            {historyError && (
              <div role="alert" className="modal-error">
                {historyError}{" "}
                <button
                  className="button"
                  onClick={() => setAttempt(attempt + 1)}
                >
                  Retry
                </button>
              </div>
            )}
            {commits?.length === 0 && (
              <div className="sidebar-empty">
                {filter ? "No matching commits" : "No commits yet"}
              </div>
            )}
          </div>
        </>
      )}
      {error && (
        <div role="alert" className="modal-error">
          {error}
        </div>
      )}
    </WorkspaceDialog>
  );
}
