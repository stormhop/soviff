import { create } from "zustand";
import { api } from "../../../shared/api/client";
import {
  comparisons,
  emptyNotes,
  type CommentAnchor,
  type Diff,
  type Line,
  type LineEditTarget,
  type Notes,
  type Query,
  type Snapshot,
} from "./types";
import { shortRef } from "../../../features/revision-picker/ui/ComparisonDialog";

export type ReviewScope = {
  repo: string;
  worktreePath?: string;
  worktreeBranch?: string;
  baseCommit?: string;
};

export type ReviewContext = {
  repo: string;
  branch: string;
  head: string;
  comparison: string;
  path: string;
  diff: string;
};

type ReviewState = {
  query: Query;
  agentScope: ReviewScope;
  snapshot: Snapshot | null;
  selected: string;
  diff: Diff | null;
  notes: Notes;
  lineEdit: LineEditTarget | null;
  anchor: CommentAnchor | null;
  draft: string;
  filter: string;
  saved: string;
  error: string;
  checkedHashes: Record<string, string>;
  setQuery: (query: Query, options?: { clearFilter?: boolean; clearHashes?: boolean }) => void;
  setAgentScope: (scope: ReviewScope) => void;
  setSnapshot: (snapshot: Snapshot | null) => void;
  setSelected: (file: string) => void;
  setDiff: (diff: Diff | null, file?: string) => void;
  hydrateNotes: (notes: Notes) => void;
  changeNotes: (next: Notes) => void;
  setLineEdit: (target: LineEditTarget | null) => void;
  setAnchor: (anchor: CommentAnchor | null) => void;
  setDraft: (draft: string) => void;
  setFilter: (filter: string) => void;
  setError: (error: string) => void;
  startComment: (line: Line, side: "old" | "new") => void;
  addComment: () => void;
  toggleResolveComment: (id: string) => void;
  deleteComment: (id: string) => void;
  markViewed: (targetPath?: string) => void;
};

const confirmedNotes = new Map<string,Notes>();
let saveQueue: Promise<unknown> = Promise.resolve();
let saveVersion = 0;

export const useReviewStore = create<ReviewState>((set, get) => ({
  query: { repo: "", mode: "working", base: "" },
  agentScope: { repo: "" },
  snapshot: null,
  selected: "",
  diff: null,
  notes: emptyNotes(),
  lineEdit: null,
  anchor: null,
  draft: "",
  filter: "",
  saved: "Saved locally",
  error: "",
  checkedHashes: {},
  setQuery: (query, options) =>
    set((state) => {
      const changed =
        query.repo !== state.query.repo ||
        query.mode !== state.query.mode ||
        query.base !== state.query.base ||
        (query.head || "") !== (state.query.head || "");
      return {
        query,
        ...(changed ? { diff: null, lineEdit: null, anchor: null, draft: "" } : {}),
        ...(options?.clearFilter ? { filter: "" } : {}),
        ...(options?.clearHashes ? { checkedHashes: {} } : {}),
      };
    }),
  setAgentScope: (agentScope) => set({ agentScope }),
  setSnapshot: (snapshot) =>
    set((state) => {
      if (!snapshot) return { snapshot: null };
      const current = state.selected;
      const keepCurrent = Boolean(current && snapshot.files.some((f) => f.path === current));
      const nextSelected = keepCurrent ? current : snapshot.files[0]?.path || "";
      const nextLineEdit =
        state.lineEdit &&
        (state.lineEdit.repo !== snapshot.repo ||
          state.lineEdit.mode !== state.query.mode ||
          !snapshot.files.some((f) => f.path === state.lineEdit?.path))
          ? null
          : state.lineEdit;
      return {
        snapshot,
        selected: nextSelected,
        lineEdit: nextLineEdit,
        ...(!nextSelected || nextSelected !== current ? { diff: null, anchor: null, draft: "" } : {}),
      };
    }),
  setSelected: (file) =>
    set((state) => {
      if (file === state.selected) return state;
      return {
        selected: file,
        diff: null,
        lineEdit: null,
        anchor: null,
        draft: "",
        error: "",
      };
    }),
  setDiff: (diff, file) =>
    set((state) => {
      const target = file ?? state.selected;
      if (target !== state.selected) return state;
      const checkedHashes =
        diff && target
          ? { ...state.checkedHashes, [target]: diff.hash }
          : state.checkedHashes;
      return { diff, checkedHashes };
    }),
  hydrateNotes: (notes) => { confirmedNotes.set(JSON.stringify(get().query),notes);set({notes,saved:"Saved locally"}); },
  changeNotes: (next) => {
    const version = ++saveVersion;
    const scope = get().query;
    const key = JSON.stringify(scope);
    if (!confirmedNotes.has(key)) confirmedNotes.set(key,get().notes);
    set({ notes: next, saved: "Saving…" });
    saveQueue = saveQueue
      .catch(() => {})
      .then(() => api("save", { ...scope, notes: next }))
      .then(() => {
        confirmedNotes.set(key,next);
        if (version === saveVersion && JSON.stringify(get().query) === key) set({ saved: "Saved locally" });
      })
      .catch((e) => {
        if (version === saveVersion && JSON.stringify(get().query) === key) {
          set({
            notes:confirmedNotes.get(key)!,
            saved: "Save failed",
            error: e instanceof Error ? e.message : String(e),
          });
        }
      });
  },
  setLineEdit: (lineEdit) => set({ lineEdit }),
  setAnchor: (anchor) => set({ anchor }),
  setDraft: (draft) => set({ draft }),
  setFilter: (filter) => set({ filter }),
  setError: (error) => set({ error }),
  startComment: (lineObj, side) => {
    const diff = get().diff;
    const line = side === "old" ? lineObj.old : lineObj.new;
    if (!line || !diff) return;
    set({
      anchor: { line, side, quote: lineObj.text, hash: diff.hash },
      draft: "",
    });
  },
  addComment: () => {
    const { draft, anchor, diff, selected, notes, changeNotes } = get();
    if (!draft.trim() || !anchor || !diff) return;
    changeNotes({
      ...notes,
      comments: [
        ...notes.comments,
        {
          id: crypto.randomUUID(),
          path: selected,
          line: anchor.line,
          side: anchor.side,
          quote: anchor.quote,
          body: draft.trim(),
          hash: anchor.hash,
          resolved: false,
        },
      ],
    });
    set({ anchor: null, draft: "" });
  },
  toggleResolveComment: (id) => {
    const { notes, changeNotes } = get();
    changeNotes({
      ...notes,
      comments: notes.comments.map((c) => (c.id === id ? { ...c, resolved: !c.resolved } : c)),
    });
  },
  deleteComment: (id) => {
    const { notes, changeNotes } = get();
    changeNotes({
      ...notes,
      comments: notes.comments.filter((c) => c.id !== id),
    });
  },
  markViewed: (targetPath) => {
    const { diff, selected, notes, changeNotes } = get();
    const path = targetPath || selected;
    if (!diff || !path) return;
    const next = { ...notes.viewed };
    if (notes.viewed[path] === diff.hash) delete next[path];
    else next[path] = diff.hash;
    changeNotes({ ...notes, viewed: next });
  },
}));

export function formatComparisonLabel(query: Query, snapshot: Snapshot | null): string {
  if (query.mode === "turn") return `${shortRef(query.base)} → ${shortRef(query.head || "")}`;
  const before =
    query.mode === "task" || query.mode === "commit"
      ? shortRef(snapshot?.base || "")
      : query.mode === "branch"
        ? `${query.base} · ${shortRef(snapshot?.base || "")}`
        : query.mode === "unstaged"
          ? "Index"
          : snapshot?.head
            ? "HEAD"
            : "Empty tree";
  const after =
    query.mode === "task"
      ? "Task worktree"
      : query.mode === "commit"
        ? shortRef(snapshot?.target || "")
        : query.mode === "branch"
          ? "HEAD"
          : query.mode === "staged"
            ? "Index"
            : "Working tree";
  if (query.mode === "commit") return `${snapshot?.base} → ${snapshot?.target}`;
  if (query.mode === "branch") return `Merge base of ${query.base} (${snapshot?.base}) → HEAD`;
  return `${before} → ${after}`;
}

export function buildReviewFeedback(
  query: Query,
  snapshot: Snapshot | null,
  notes: Notes,
  taskSourceRepo: string,
): string {
  const active = notes.comments.filter((c) => !c.resolved);
  const comparison = formatComparisonLabel(query, snapshot);
  const heading = `# Code review — ${(taskSourceRepo || snapshot?.repo)?.split("/").pop()}\n\nBranch: ${snapshot?.branch}\nHEAD: ${snapshot?.head}\nComparison: ${comparisons[query.mode]} (${comparison})`;
  return (
    heading +
    (notes.summary.trim() ? `\n\n## Summary\n\n${notes.summary.trim()}` : "") +
    "\n\n## Feedback\n\n" +
    (active.length
      ? active
          .map(
            (c, i) =>
              `${i + 1}. ${c.path}:${c.line} (${c.side === "old" ? "old" : "new"} side)\n\n   ${c.body.replace(/\n/g, "\n   ")}\n\n   Context: ${c.quote}\n   Diff fingerprint: ${c.hash}`,
          )
          .join("\n\n")
      : "No open comments.") +
    "\n"
  );
}

export function isFileViewed(
  notes: Notes,
  checkedHashes: Record<string, string>,
  filePath: string,
): boolean {
  return (
    Object.hasOwn(notes.viewed, filePath) &&
    (!Object.hasOwn(checkedHashes, filePath) || checkedHashes[filePath] === notes.viewed[filePath])
  );
}

export function computeFileStats(
  snapshot: Snapshot | null,
  selected: string,
  diff: Diff | null,
): Record<string, { added: number; deleted: number }> {
  const next: Record<string, { added: number; deleted: number }> = {};
  for (const f of snapshot?.files || []) {
    if (!f.binary && ((f.added || 0) > 0 || (f.deleted || 0) > 0)) {
      next[f.path] = { added: f.added || 0, deleted: f.deleted || 0 };
    }
  }
  if (selected && diff && !diff.binary) {
    next[selected] = { added: diff.added, deleted: diff.deleted };
  }
  return next;
}
