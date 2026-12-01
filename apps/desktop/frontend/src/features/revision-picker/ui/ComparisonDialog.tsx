import { useEffect, useState } from "react";
import { useHistoryQuery } from "../../../shared/api/query-client";
import { Icon } from "../../../shared/ui/Icon";
import { Button, IconButton, SegmentedControl } from "../../../shared/ui/Primitives";

export type Query = {
  repo: string;
  mode: string;
  base: string;
  head?: string;
};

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
  const historyQuery = useHistoryQuery(query.repo, true);
  const history = historyQuery.data ?? null;
  const historyError =
    historyQuery.isError && historyQuery.error
      ? historyQuery.error instanceof Error
        ? historyQuery.error.message
        : String(historyQuery.error)
      : "";
  const [range, setRange] = useState(query.mode === "commit" && !!query.base);
  const [search, setSearch] = useState("");
  const [base, setBase] = useState(query.mode === "commit" ? query.base : "");
  const [head, setHead] = useState(
    query.mode === "commit" ? query.head || "HEAD" : "HEAD",
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, close]);

  const filter = search.trim().toLowerCase();
  const commits = history?.commits.filter((c) =>
    [c.hash, c.subject, c.author].some((field) =>
      field.toLowerCase().includes(filter),
    ),
  );

  return (
    <div
      className="scrim"
      onMouseDown={() => {
        if (!busy) close();
      }}
    >
      <div
        className="modal revision-dialog"
        role="dialog"
        aria-label="Git revisions"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <Icon name="diff" size={16} />
          <h2 className="grow">Git revisions</h2>
          <SegmentedControl
            value={range ? "range" : "commits"}
            options={[
              { value: "commits", label: "Recent commits" },
              { value: "range", label: "Compare range" },
            ]}
            onChange={(v) => setRange(v === "range")}
          />
          <IconButton
            icon="x"
            size="sm"
            tip="Close"
            aria-label="Close revisions"
            disabled={busy}
            onClick={close}
          />
        </div>

        <div className="modal-body revision-form">
          {range ? (
            <form
              className="revision-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (head.trim() && !busy) apply(base.trim(), head.trim());
              }}
            >
              <div className="field">
                <label htmlFor="rev-from">From</label>
                <input
                  id="rev-from"
                  className="text-input mono full-width"
                  list="git-refs"
                  aria-label="From revision"
                  autoFocus
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="First parent of target"
                  value={base}
                  onChange={(e) => setBase(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="rev-to">To</label>
                <input
                  id="rev-to"
                  className="text-input mono full-width"
                  list="git-refs"
                  aria-label="To revision"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="Branch, tag or commit"
                  value={head}
                  onChange={(e) => setHead(e.target.value)}
                />
              </div>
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
              <div className="form-actions">
                <Button variant="ghost" disabled={busy} onClick={close}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={busy || !head.trim()}>
                  Compare revisions
                </Button>
              </div>
            </form>
          ) : (
            <>
              <label className="filter">
                <Icon name="search" size={14} />
                <input
                  autoFocus
                  aria-label="Find a commit"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="Find by message, author or SHA…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <div
                className="scroll revision-list"
                aria-label="Recent commits"
              >
                {commits?.map((c) => (
                  <button
                    key={c.hash}
                    type="button"
                    className="opt"
                    disabled={busy}
                    onClick={() => apply("", c.hash)}
                  >
                    <Icon name="commit" size={14} />
                    <span className="grow shrink-content">
                      <span
                        className="ellipsize"
                      >
                        {c.subject || "(No subject)"}
                      </span>
                      <span className="sub">
                        {c.author} · {new Date(c.date).toLocaleDateString()}
                      </span>
                    </span>
                    <span className="mono faint text-xs">
                      {c.shortHash}
                    </span>
                  </button>
                ))}
                {!history && !historyError && (
                  <div className="skel-stack loading-section" role="status" aria-label="Loading history">
                    {["78%", "64%", "82%", "58%", "70%"].map((w, i) => (
                      <div key={i} className="skel-row">
                        <span className="skel skel-revision-dot" />
                        <div className="skel-stack skel-revision-text">
                          <span className="skel skel-line-height" style={{ width: w }} />
                          <span className="skel skel-short-meta" />
                        </div>
                        <span className="skel skel-hash" />
                      </div>
                    ))}
                  </div>
                )}
                {historyError && (
                  <div
                    role="alert"
                    className="revision-error-actions"
                  >
                    <span>{historyError}</span>
                    <Button size="sm" variant="ghost" onClick={() => void historyQuery.refetch()}>
                      Retry
                    </Button>
                  </div>
                )}
                {commits?.length === 0 && (
                  <div className="faint revision-empty">
                    {filter ? "No matching commits" : "No commits yet"}
                  </div>
                )}
              </div>
            </>
          )}

          {error && (
            <div
              role="alert"
              className="revision-error"
            >
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
