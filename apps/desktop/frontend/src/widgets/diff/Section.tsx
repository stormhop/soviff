import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { SelectField } from "@/components/ui/select";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Markdown from "react-markdown";
import { api } from "../../shared/api/client";
import {
  useGitStateQuery,
  invalidateRepoQueries,
} from "../../shared/api/query-client";
import {
  getFileStageState,
  stageOrUnstageFile,
  stageOrUnstageHunk,
} from "../../features/git-index/model/git-index";
import { openSidebarTab } from "../right-sidebar/tabs";
import { DiffSurface, type Anchor } from "../editor/DiffSurface";
import type { DiskFile, FileDocument } from "../editor/document";
import { sectionFileDocument } from "../editor/document";
import type { FileEntry, Diff } from "../../entities/diff/model/types";
import type { Note } from "./review";
import { DiffStat } from "../../shared/ui/DiffStat";
import { ChevronDown, ChevronRight, ExternalLink, ListTree, Minus, Plus, Save, Undo2 } from "lucide-react";
import { Hint } from "../../shared/ui/Hint";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import { isEditableFileDiffScope } from "./file-diff-entity";
const emptySubscribe = () => () => {};
const emptySnapshot = () => 0;
function ImagePair({
  file,
  left,
  right,
}: {
  file: string;
  left: DiskFile;
  right: DiskFile;
}) {
  const [mode, set] = useState("Side-by-side"),
    [amount, slide] = useState(50);
  const image = (v: DiskFile) =>
    v.encoding === "base64"
      ? "data:image/" + file.split(".").pop() + ";base64," + v.content
      : "data:image/svg+xml," + encodeURIComponent(v.content);
  return (
    <div className="image-diff">
      <SelectField
        value={mode}
        onValueChange={set}
        aria-label={msg("Image comparison")}
        className="w-full min-w-0"
        options={["Side-by-side", "Swipe", "Onion skin"].map((s) => ({ value: s, label: msg(s) }))}
      />
      {mode !== "Side-by-side" && (
        <input
          aria-label={msg("Blend")}
          type="range"
          value={amount}
          onChange={(e) => slide(+e.target.value)}
        />
      )}
      <div style={{ position: "relative", display: "flex", height: 220 }}>
        {[left, right].map(
          (v, i) =>
            v.content && (
              <img
                key={i}
                alt={i ? "Modified" : "Original"}
                src={image(v)}
                style={{
                  objectFit: "contain",
                  width: mode === "Side-by-side" ? "50%" : "100%",
                  height: "100%",
                  position: mode === "Side-by-side" ? "relative" : "absolute",
                  opacity: i && mode === "Onion skin" ? amount / 100 : 1,
                  clipPath:
                    i && mode === "Swipe"
                      ? `inset(0 ${100 - amount}% 0 0)`
                      : undefined,
                }}
              />
            ),
        )}
      </div>
    </div>
  );
}
export function Section({
  tabId,
  ws,
  repo,
  entity,
  file,
  split,
  whitespace,
  notes,
  visible,
  collapsed,
  toggle,
}: {
  tabId: string;
  ws: string;
  repo: string;
  entity: string;
  file: FileEntry;
  split: boolean;
  whitespace: boolean;
  notes: Note[];
  visible: boolean;
  collapsed: boolean;
  toggle: () => void;
}) {
  const language = useLanguage();
  const [force, load] = useState(false),
    [anchor, setAnchor] = useState<Anchor>(),
    [body, write] = useState(""),
    [reply, setReply] = useState(""),
    [error, fail] = useState(""),
    [applying, setApplying] = useState(false);
  const qc = useQueryClient();
  const large = (file.added || 0) + (file.deleted || 0) > 3000;
  const editable = isEditableFileDiffScope(entity) && !file.submodule && file.status !== "D" && !file.binary;
  const image = /\.(png|jpe?g|gif|webp|svg)$/i.test(file.path);
  const documentEnabled = editable && visible && !collapsed && (!large || force) && !image;
  const documentKey = tabId + ":" + entity + ":" + file.path;
  const [documentLease, setDocumentLease] = useState<{ key: string; document: FileDocument } | null>(null);
  const document = documentEnabled && documentLease?.key === documentKey ? documentLease.document : null;
  useSyncExternalStore(document?.subscribe ?? emptySubscribe, document?.snapshot ?? emptySnapshot);
  useEffect(() => {
    if (!documentEnabled) {
      setDocumentLease(null);
      return;
    }
    const lease = sectionFileDocument(tabId, ws, file.path);
    setDocumentLease({ key: documentKey, document: lease.model });
    void lease.model.refresh();
    const changed = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.workspaceId === ws && detail.paths?.some((path: string) => path === "." || path === file.path || file.path.startsWith(path + "/")))
        void lease.model.refresh();
    };
    window.addEventListener("workspace-fs-changed", changed);
    return () => {
      window.removeEventListener("workspace-fs-changed", changed);
      lease.release();
    };
  }, [tabId, ws, file.path, documentKey, documentEnabled]);
  const read = useQuery({
    queryKey: ["combined-diff", ws, entity, file.path, file.previousPath],
    enabled: visible && !collapsed && (!large || force),
    queryFn: ({ signal }) =>
      api<{ original: DiskFile; modified: DiskFile }>(
        "diff/section",
        {
          workspaceId: ws,
          entityId: entity,
          path: file.path,
          name: file.previousPath,
        },
        signal,
      ),
    staleTime: 15000,
  });
  const mutable = ["diff:working", "diff:staged", "diff:unstaged"].includes(
      entity,
    ),
    git = useGitStateQuery(repo, mutable);
  const staged =
    getFileStageState(git.data, file.path) === "full" ||
    entity === "diff:staged";
  const content = read.data;
  useEffect(() => {
    if (editable && document && !read.isStale && content?.modified)
      document.seed(content.modified);
  }, [editable, document, read.isStale, content?.modified]);
  async function save() {
    if (!document) return;
    await document.save();
    invalidateRepoQueries(repo);
    await qc.invalidateQueries({ queryKey: ["combined-diff", ws] });
  }
  async function change(action: string, comment: Partial<Note>) {
    try {
      await api("diff/comment", {
        workspaceId: ws,
        entityId: entity,
        action,
        comment,
      });
      await qc.invalidateQueries({ queryKey: ["diff-comments", ws, entity] });
      write("");
      setAnchor(undefined);
      setReply("");
    } catch (e) {
      fail(String(e));
    }
  }
  async function fileAction(action: string, index?: number, hash?: string) {
    const state = git.data;
    if (!state || applying) return;
    fail("");
    setApplying(true);
    try {
      if (action === "discard") {
        const expected = {
          repo,
          path: file.path,
          expectedIndex: state.indexTree,
          expectedHead: state.head,
          expectedBranch: state.branch,
        };
        const diff = await api<Diff>("git/preview", {
          ...expected,
          mode: "unstaged",
        });
        if (!(await confirmAction({ title: msg("Discard changes to ") + file.path + "?", description: msg("This cannot be undone."), confirmLabel: msg("Discard"), destructive: true }))) return;
        await api("git/discard-file", {
          ...expected,
          workspaceId: ws,
          hash: diff.hash,
        });
      } else if (index !== undefined)
        await stageOrUnstageHunk({
          repo,
          path: file.path,
          hunkIndex: index,
          hash,
          mode: staged ? "staged" : "unstaged",
          gitState: state,
        });
      else
        await stageOrUnstageFile({
          repo,
          path: file.path,
          unstage: staged,
          gitState: state,
        });
      invalidateRepoQueries(repo);
      await qc.invalidateQueries({ queryKey: ["combined-diff", ws] });
    } catch (e) {
      fail(String(e));
    } finally {
      setApplying(false);
    }
  }
  const [inspectHunks, showHunks] = useState(false);
  const stageState = getFileStageState(git.data, file.path);
  const main = useWorkspacesStore((s) => s.byId[ws]?.isMain);
  const hunkMode =
    entity === "diff:staged" ||
    entity === "diff:unstaged" ||
    (main && entity === "diff:working" && stageState !== "partial");
  const hunks = useQuery({
    queryKey: [
      "diff-hunks",
      repo,
      entity,
      file.path,
      git.data?.indexTree,
      content?.modified.mtime,
      git.data?.head,
    ],
    enabled: inspectHunks && visible && !!hunkMode && !!content && !collapsed,
    queryFn: () =>
      api<Diff>("git/preview", {
        repo,
        path: file.path,
        mode: staged ? "staged" : "unstaged",
        expectedHead: git.data?.head,
        expectedBranch: git.data?.branch,
        expectedIndex: git.data?.indexTree,
      }),
  });
  const runAction = useRef(fileAction);
  runAction.current = fileAction;
  const hunkButtons = useMemo(() => {
    const preview = hunks.data;
    if (applying || !inspectHunks || !preview?.canSelectHunks) return;
    return preview.lines
      .filter((line) => line.kind === "hunk")
      .map((line, i) => ({
        line: Number(/\+(\d+)/.exec(line.text)?.[1] || 1),
        label: (staged ? msg("Unstage") : msg("Stage")) + msg(" hunk ") + (i + 1),
        apply: () => void runAction.current("stage", i, preview.hash),
      }));
  }, [language, inspectHunks, hunks.data, staged, applying]);
  const form = (
    <textarea
      aria-label={msg("Review note")}
      autoFocus
      value={body}
      onChange={(e) => write(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setAnchor(undefined);
          setReply("");
        }
        if (e.key === "Enter" && !e.shiftKey && body.trim()) {
          e.preventDefault();
          void change(
            reply ? "reply" : "add",
            reply ? { id: reply, body } : { ...anchor, path: file.path, body },
          );
        }
      }}
    />
  );
  return (
    <article className="diff-section" data-editable={editable}>
      <div className="diff-section-header sticky top-0 z-10 flex w-full items-center bg-background px-3 py-1.5 text-left text-xs transition-colors hover:bg-accent">
        <span data-diff-path className="min-w-0 flex-1 truncate text-muted-foreground">{file.path}</span>
        <span className="ml-1 font-medium">{file.status}</span>
        <span className="ml-2 tabular-nums"><DiffStat added={file.added || 0} deleted={file.deleted || 0} /></span>
        <div className="ml-2 flex shrink-0 items-center gap-1">
          {hunkMode && !file.binary && !file.submodule && (
            <Hint label={msg("Hunks")}><button aria-label={msg("Hunks")} aria-pressed={inspectHunks} onClick={() => showHunks(!inspectHunks)}><ListTree /></button></Hint>
          )}
          {mutable && git.data && (
            <>
              <Hint label={staged ? msg("Unstage file") : msg("Stage file")}>
                <button aria-label={staged ? msg("Unstage file") : msg("Stage file")} disabled={applying} onClick={() => void fileAction("stage")}>
                  {staged ? <Minus /> : <Plus />}
                </button>
              </Hint>
              {!staged && (
                <Hint label={msg("Discard")}><button aria-label={msg("Discard")} disabled={applying} onClick={() => void fileAction("discard")}><Undo2 /></button></Hint>
              )}
            </>
          )}
          {!file.submodule && file.status !== "D" && (
            <Hint label={msg("Open file")}>
              <button aria-label={msg("Open file")} onClick={() => void openSidebarTab(ws, "editor", file.path, file.path)}><ExternalLink /></button>
            </Hint>
          )}
          {editable && document?.dirty && <Hint label={msg("Save")}><button aria-label={msg("Save")} disabled={!!document.external} onClick={() => void save()}><Save /></button></Hint>}
          <button aria-label={(collapsed ? msg("Expand ") : msg("Collapse ")) + file.path} aria-expanded={!collapsed} onClick={toggle}>
            {collapsed ? <ChevronRight /> : <ChevronDown />}
          </button>
        </div>
      </div>
      {document?.error && <div role="alert" className="editor-toolbar">{document.error}</div>}
      {editable && document?.external && (
        <div className="editor-toolbar" role="alert">
          <strong>{msg("File changed on disk")}</strong>
          <button onClick={() => document.accept(document.external!)}>{msg("Reload")}</button>
          <button onClick={() => document.keep()}>{msg("Keep mine")}</button>
        </div>
      )}
      {!collapsed && (
        <>
          {large && !force ? (
            <button onClick={() => load(true)}>{msg("Large diff · Load changes")}</button>
          ) : read.error ? (
            <button onClick={() => void read.refetch()}>
              {read.error.message}{msg(" · Retry")}</button>
          ) : !visible || !content || (editable && (!document || document.loading)) ? (
            <div aria-busy="true" className="diff-section-body diff-placeholder" style={{ height: Math.max(60, Math.min(4000, ((file.added ?? 0) + (file.deleted ?? 0) + 8) * 20 + 12)) }} />
          ) : image ? (
            <ImagePair
              file={file.path}
              left={content.original}
              right={content.modified}
            />
          ) : content.original.binary || content.modified.binary ? (
            <p>{msg("Binary file")}</p>
          ) : (
            <div className="diff-section-body">
              <DiffSurface
                fit
                path={file.path}
                split={split}
                notes={notes}
                whitespace={whitespace}
                hunks={hunkButtons}
                original={content.original.content}
                modified={editable && document ? document.model.getValue() : content.modified.content}
                modifiedModel={editable ? document?.model : undefined}
                editable={editable}
                onNote={(a) => {
                  setAnchor(a);
                  setReply("");
                  write("");
                }}
              />
            </div>
          )}
          {anchor && (
            <div className="review-note">{msg("Line ")}{anchor.start} {form}
            </div>
          )}
          {notes.map((n) => (
            <div
              key={n.id}
              className="review-note"
              tabIndex={-1}
              data-note-id={n.id}
            >
              <b>{msg("Line ")}{n.start}
                {n.end !== n.start ? "–" + n.end : ""}
              </b>{" "}
              {n.outdated ? msg("Outdated") : n.status === "sent" ? msg("Sent") : ""}
              {n.status !== "resolved" && <Markdown>{n.body}</Markdown>}
              <button
                onClick={() =>
                  void change(n.status === "resolved" ? "reopen" : "resolve", {
                    id: n.id,
                  })
                }
              >
                {n.status === "resolved" ? msg("Reopen") : msg("Resolve")}
              </button>
              <button
                onClick={() => {
                  setReply(n.id);
                  setAnchor(undefined);
                  write("");
                }}
              >
                {msg("Reply")}
              </button>
              <button onClick={() => void change("delete", { id: n.id })}>{msg("Delete")}</button>
              {reply === n.id && form}
            </div>
          ))}
        </>
      )}
      {(error || (inspectHunks && hunks.error)) && (
        <p role="alert">{error || hunks.error?.message}</p>
      )}
    </article>
  );
}
