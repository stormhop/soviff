import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../shared/api/client";
import { Icon } from "../../../shared/ui/Icon";
import { Kbd } from "../../../shared/ui/Kbd";
import { Button } from "../../../shared/ui/Primitives";
import { highlightCode } from "../../../widgets/diff-viewer/lib/highlight";

type EditPreview = {
  text: string;
  start: number;
  end: number;
  fileHash: string;
  expectedHead: string;
  expectedIndex: string;
  expectedBranch: string;
};
type EditResult = { message: string; staged: boolean; saved: boolean };

export function InlineLineEditor({
  repo,
  mode,
  base,
  head,
  path,
  hash,
  start,
  rangeEnd,
  indexPreview = false,
  blankLine = false,
  onCancel,
  onSaved,
}: {
  repo: string;
  mode: string;
  base?: string;
  head?: string;
  path: string;
  hash: string;
  start: number;
  rangeEnd: number;
  indexPreview?: boolean;
  blankLine?: boolean;
  onCancel: () => void;
  onSaved: (message: string) => void;
}) {
  const maxEnd = Math.min(start + 199, Math.max(start, rangeEnd));
  const request = useRef(0);
  const mounted = useRef(false);
  const [preview, setPreview] = useState<EditPreview | null>(null);
  const [end, setEnd] = useState(maxEnd);
  const [endInput, setEndInput] = useState(String(maxEnd));
  const [replacement, setReplacement] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [keepBlankLine, setKeepBlankLine] = useState(blankLine);
  const [activeLine, setActiveLine] = useState(0);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [dirty, setDirty] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const replacementSize = useMemo(
    () => new TextEncoder().encode(replacement).length,
    [replacement],
  );
  const codeLines = useMemo(() => replacement.split("\n"), [replacement]);
  const highlightedLines = useMemo(
    () => codeLines.map((line) => highlightCode(line)),
    [codeLines],
  );

  useEffect(() => {
    setEnd(maxEnd);
    setEndInput(String(maxEnd));
    setDirty(false);
    setActiveLine(0);
  }, [path, hash, start, maxEnd]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current++;
    };
  }, []);

  useEffect(() => {
    const id = ++request.current;
    setLoading(true);
    setError("");
    setPreview(null);
    api<EditPreview>("git/edit-preview", {
      repo,
      mode,
      ...(base ? { base } : {}),
      ...(head ? { head } : {}),
      path,
      hash,
      start,
      end,
      ...(indexPreview ? { indexPreview: true } : {}),
    })
      .then((result) => {
        if (request.current !== id) return;
        setPreview(result);
        if (!dirty) {
          setReplacement(result.text);
          setActiveLine(0);
        }
        requestAnimationFrame(() => editor.current?.focus());
      })
      .catch((e: unknown) => {
        if (request.current === id) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (request.current === id) setLoading(false);
      });
    return () => {
      request.current++;
    };
  }, [repo, mode, base, head, path, hash, start, end, maxEnd, indexPreview, attempt]);

  function syncActiveLine(target: HTMLTextAreaElement) {
    const pos = target.selectionStart ?? 0;
    const before = target.value.slice(0, pos);
    const lineIdx = before.split("\n").length - 1;
    setActiveLine(lineIdx);
  }

  function applyEndValue(raw: string) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      setEndInput(String(end));
      return;
    }
    const clamped = Math.max(start, Math.min(parsed, maxEnd));
    setEnd(clamped);
    setEndInput(String(clamped));
  }

  async function save(stage: boolean) {
    if (!preview || loading || busy || end < start || end > maxEnd) return;
    setBusy(true);
    setError("");
    try {
      const normalized = replacement.replace(/\r\n?/g, "\n");
      const result = await api<EditResult>("git/edit", {
        repo,
        mode,
        ...(base ? { base } : {}),
        ...(head ? { head } : {}),
        path,
        hash,
        start,
        end,
        fileHash: preview.fileHash,
        expectedHead: preview.expectedHead,
        expectedIndex: preview.expectedIndex,
        expectedBranch: preview.expectedBranch,
        replacement: normalized,
        stage,
        ...(keepBlankLine && normalized === "" ? { keepBlankLine: true } : {}),
        ...(indexPreview ? { indexPreview: true } : {}),
      });
      if (result.saved) onSaved(result.message);
      if (!mounted.current) return;
      if (!result.saved || (stage && !result.staged)) {
        setError(result.message || "The edit could not be completed.");
        return;
      }
      onCancel();
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const canSave =
    !busy && !loading && Boolean(preview) && end >= start && replacementSize <= 65536;

  return (
    <section
      className="inline-editor"
      data-testid="inline-line-editor"
      aria-label="Edit working lines"
    >
      {loading ? (
        <div
          className="skel-diff"
          data-testid="line-edit-loading"
          role="status"
          aria-label="Loading editable lines"
        >
          {["52%", "76%", "64%", "82%", "48%"].map((w, i) => (
            <span key={i} className="skel skel-line-height" style={{ width: w }} />
          ))}
        </div>
      ) : (
        <div className="inline-editor-scroll scroll">
          <div className="inline-editor-gutter" aria-hidden="true">
            {codeLines.map((_, i) => (
              <span key={i} className={i === activeLine ? "ln on" : "ln"}>
                {start + i}
              </span>
            ))}
          </div>
          <div className="inline-editor-stage">
            <pre className="inline-editor-hl" aria-hidden="true">
              {highlightedLines.map((tokens, i) => (
                <Fragment key={i}>
                  {tokens.length > 0 ? tokens : " "}
                  {i < highlightedLines.length - 1 ? "\n" : ""}
                </Fragment>
              ))}
            </pre>
            <textarea
              ref={editor}
              className="inline-editor-ta"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              wrap="off"
              data-testid="line-edit-replacement"
              aria-label="Replacement text"
              maxLength={65536}
              value={replacement}
              disabled={busy || !preview}
              onChange={(event) => {
                setReplacement(event.target.value);
                setDirty(true);
                syncActiveLine(event.target);
              }}
              onSelect={(event) => syncActiveLine(event.currentTarget)}
              onClick={(event) => syncActiveLine(event.currentTarget)}
              onKeyUp={(event) => syncActiveLine(event.currentTarget)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onCancel();
                } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && canSave) {
                  e.preventDefault();
                  void save(false);
                } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSave) {
                  e.preventDefault();
                  void save(true);
                } else if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
                  e.preventDefault();
                  const target = e.currentTarget;
                  const selStart = target.selectionStart;
                  const selEnd = target.selectionEnd;
                  const indent = replacement.includes("\t") ? "\t" : "  ";
                  const next =
                    replacement.slice(0, selStart) + indent + replacement.slice(selEnd);
                  setReplacement(next);
                  setDirty(true);
                  const nextPos = selStart + indent.length;
                  requestAnimationFrame(() => {
                    target.selectionStart = nextPos;
                    target.selectionEnd = nextPos;
                    syncActiveLine(target);
                  });
                }
              }}
            />
          </div>
        </div>
      )}

      {!loading && replacement === "" && (
        <div className="bar-note">
          <span>Empty text deletes the selected line range.</span>
          <label>
            <input
              data-testid="line-edit-keep-blank"
              type="checkbox"
              checked={keepBlankLine}
              disabled={busy || !preview}
              onChange={(event) => {
                setKeepBlankLine(event.target.checked);
                setDirty(true);
              }}
            />
            Keep one blank line
          </label>
        </div>
      )}

      {replacementSize > 65536 && (
        <div className="bar-err" role="alert">
          Replacement text exceeds 64 KiB.
        </div>
      )}

      {error && (
        <div className="bar-err" data-testid="line-edit-error" role="alert">
          {error}{" "}
          {!preview && (
            <Button
              size="sm"
              variant="ghost"
              data-testid="line-edit-retry"
              disabled={busy}
              onClick={() => setAttempt((value) => value + 1)}
            >
              Retry
            </Button>
          )}
        </div>
      )}

      <div className="bar">
        <Icon name="pencil" size={14} />
        <span className="bar-meta grow">
          <span>Editing working copy</span>
          <span className="bar-dot" aria-hidden="true">
            ·
          </span>
          <span
            className={`bar-range ${dirty ? "locked" : ""}`}
            data-tip={
              dirty
                ? "Save or cancel edits before changing range"
                : `Editable hunk lines (${start}–${maxEnd})`
            }
          >
            <span className="bar-range-lbl">Lines</span>
            <output data-testid="line-edit-start">{start}</output>
            <span className="bar-range-sep">–</span>
            <input
              className="bar-input"
              aria-label="End line (inclusive)"
              data-testid="line-edit-end"
              type="number"
              inputMode="numeric"
              min={start}
              max={maxEnd}
              value={endInput}
              disabled={loading || busy || dirty}
              onChange={(event) => {
                const raw = event.target.value;
                setEndInput(raw);
                const next = Number(raw);
                if (Number.isInteger(next) && next >= start && next <= maxEnd) {
                  setEnd(next);
                }
              }}
              onBlur={(event) => applyEndValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyEndValue(event.currentTarget.value);
                }
              }}
            />
          </span>
          {!loading && (
            <span className="faint num">
              {codeLines.length} {codeLines.length === 1 ? "line" : "lines"}
            </span>
          )}
          {busy && <span role="status">Saving…</span>}
        </span>
        <Button
          size="sm"
          variant="ghost"
          data-testid="line-edit-cancel"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel <Kbd keys={["esc"]} />
        </Button>
        <Button
          size="sm"
          variant="outline"
          data-testid="line-edit-save"
          disabled={!canSave}
          onClick={() => void save(false)}
        >
          Save <Kbd keys={["mod", "S"]} />
        </Button>
        <Button
          size="sm"
          variant="primary"
          data-testid="line-edit-save-stage"
          disabled={!canSave}
          onClick={() => void save(true)}
        >
          Save &amp; stage
        </Button>
      </div>
    </section>
  );
}
