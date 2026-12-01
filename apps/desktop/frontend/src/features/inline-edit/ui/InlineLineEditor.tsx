import { useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, Save, X } from "lucide-react";
import { api } from "../../../shared/api/client";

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
  const request = useRef(0);
  const mounted = useRef(false);
  const [preview, setPreview] = useState<EditPreview | null>(null);
  const [end, setEnd] = useState(start);
  const [replacement, setReplacement] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [keepBlankLine, setKeepBlankLine] = useState(blankLine);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [dirty, setDirty] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const maxEnd = Math.min(start + 199, Math.max(start, rangeEnd));
  const replacementSize = new TextEncoder().encode(replacement).length;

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
        if (!dirty) setReplacement(result.text);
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

  return (
    <section className="inline-line-editor" data-testid="inline-line-editor" aria-label="Edit working lines">
      <div className="line-editor-fields">
        <div className="line-editor-start"><span>Start line</span><output data-testid="line-edit-start">Line {start}</output></div>
        <label>
          End line (inclusive)
          <input data-testid="line-edit-end" type="number" min={start} max={maxEnd} value={end} disabled={loading || busy || dirty} onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isInteger(next)) setEnd(Math.max(start, Math.min(next, maxEnd)));
          }} />
        </label>
      </div>
      {loading ? <div className="line-edit-loading" data-testid="line-edit-loading" role="status"><LoaderCircle size={14} className="rotating" /> Loading editable lines…</div> : (
        <textarea ref={editor} data-testid="line-edit-replacement" aria-label="Replacement text" maxLength={65536} value={replacement} disabled={busy || !preview} onChange={(event) => {
          setReplacement(event.target.value);
          setDirty(true);
        }} />
      )}
      {!loading && replacement === "" && <small>Empty text deletes the selected line range.</small>}
      {!loading && replacement === "" && <label className="line-editor-blank-option"><input data-testid="line-edit-keep-blank" type="checkbox" checked={keepBlankLine} disabled={busy || !preview} onChange={(event) => {
        setKeepBlankLine(event.target.checked);
        setDirty(true);
      }} /> Keep one blank line</label>}
      {replacementSize > 65536 && <div className="line-edit-error" role="alert">Replacement text exceeds 64 KiB.</div>}
      {error && <div className="line-edit-error" data-testid="line-edit-error" role="alert">{error}</div>}
      {error && !preview && <button className="button" data-testid="line-edit-retry" disabled={busy} onClick={() => setAttempt((value) => value + 1)}>Retry</button>}
      <div className="line-edit-actions">
        <button className="button" data-testid="line-edit-cancel" disabled={busy} onClick={onCancel}><X size={13} /> Cancel</button>
        <button className="button" data-testid="line-edit-save" disabled={busy || loading || !preview || end < start || replacementSize > 65536} onClick={() => void save(false)}><Save size={13} /> Save</button>
        <button className="button primary" data-testid="line-edit-save-stage" disabled={busy || loading || !preview || end < start || replacementSize > 65536} onClick={() => void save(true)}><Check size={13} /> Save &amp; stage</button>
        {busy && <span className="line-edit-loading" role="status"><LoaderCircle size={13} className="rotating" /> Saving…</span>}
      </div>
    </section>
  );
}
