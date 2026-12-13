import { RefreshButton } from "@/components/ui/refresh-icon";
import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Markdown from "react-markdown";
import { api } from "../../shared/api/client";
import {
  type GitState,
  invalidateRepoQueries,
} from "../../shared/api/query-client";
import {
  getFileStageState,
  stageOrUnstageFile,
  stageOrUnstageHunk,
} from "../../features/git-index/model/git-index";
import { openSidebarTab } from "../right-sidebar/tabs";
import { DiffSurface, type Anchor } from "../editor/DiffSurface";
import { bufferKey, useDirty } from "../editor/buffers";
import { fileSectionQuery } from "./file-section-query";
import type { FileDocument } from "../editor/document";
import { sectionFileDocument } from "../editor/document";
import type { FileEntry, Diff } from "../../entities/diff/model/types";
import type { Note } from "./review";
import { DiffStat } from "../../shared/ui/DiffStat";
import { ChevronDown, ChevronRight, ExternalLink, ListTree, Minus, Plus, Save, Undo2 } from "lucide-react";
import { Hint } from "../../shared/ui/Hint";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import { isEditableFileDiffScope } from "./file-diff-entity";
import { fileExtension, isImageExt, isPdfExt } from "../editor/file-types";
import { ImageDiffViewer } from "./ImageDiffViewer";
import { ScrollPreview } from "./ScrollPreview";
import { scheduleEditor, type sectionQueue } from "./section-queue";
const emptySubscribe = () => () => {};
const emptySnapshot = () => 0;
export const Section = memo(function Section({
  tabId,
  ws,
  repo,
  entity,
  file,
  split,
  whitespace,
  notes,
  visible,
  first,
  scrolling,
  queue,
  fittedFiles,
  git,
  collapsed,
  force,
  load,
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
  first: boolean;
  scrolling: boolean;
  queue: ReturnType<typeof sectionQueue>;
  fittedFiles: WeakSet<FileEntry>;
  git?: GitState;
  collapsed: boolean;
  force: boolean;
  load: (path: string) => void;
  toggle: (path: string) => void;
}) {
  const language = useLanguage();
  const [anchor, setAnchor] = useState<Anchor>(),
    [body, write] = useState(""),
    [reply, setReply] = useState(""),
    [error, fail] = useState(""),
    [applying, setApplying] = useState(false);
  const qc = useQueryClient();
  const large = (file.added || 0) + (file.deleted || 0) > 3000;
  const editable = isEditableFileDiffScope(entity) && !file.submodule && file.status !== "D" && !file.binary;
  const ext = fileExtension(file.path);
  const image = isImageExt(ext) || isPdfExt(ext);
  const [ready, setReady] = useState(false);
  const [prefetch, setPrefetch] = useState(false);
  const enabled = !collapsed && (!large || force);
  const query = fileSectionQuery(ws, entity, file.path, file.previousPath);
  const read = useQuery({
    ...query,
    queryFn: ({ signal }) => queue(signal, visible, () => query.queryFn({ signal })),
    enabled: enabled && (ready || prefetch || (first && !scrolling)),
    staleTime: 15000,
    gcTime: 60000,
  });
  const content = read.data;
  const binary = content?.original.binary || content?.modified.binary;
  const dirty = useDirty((s) => editable && !!s.keys[bufferKey(ws, file.path)]);
  useEffect(() => {
    if (ready || prefetch || !enabled) return;
    const timer = window.setTimeout(() => setPrefetch(true), scrolling ? 36 : 90);
    return () => window.clearTimeout(timer);
  }, [ready, prefetch, enabled, scrolling]);
  useEffect(() => {
    if (ready || !enabled || !content || scrolling || !visible) return;
    if (first) {
      setReady(true);
      return;
    }
    return scheduleEditor(() => setReady(true));
  }, [scrolling, ready, first, visible, enabled, content]);
  const documentEnabled = enabled && ready && editable && !image && !binary && !!content;
  const [doc, setDoc] = useState<FileDocument | null>(null);
  const document = documentEnabled ? doc : null;
  const loading = !ready || !content || (documentEnabled && (!document || document.loading));
  const preview = loading && enabled && content && !dirty && !binary && !image && !notes.length;
  useSyncExternalStore(document?.subscribe ?? emptySubscribe, document?.snapshot ?? emptySnapshot);
  useEffect(() => {
    if (!documentEnabled) {
      setDoc(null);
      return;
    }
    const lease = sectionFileDocument(tabId, ws, file.path);
    setDoc(lease.model);
    return lease.release;
  }, [tabId, ws, file.path, documentEnabled]);
  useEffect(() => {
    if (!document || !content || read.isStale) return;
    document.seed(content.modified);
    if (document.disk?.mtime !== content.modified.mtime) void document.refresh();
  }, [document, read.isStale, content?.modified]);
  const stageState = getFileStageState(git, file.path);
  const staged = stageState === "full" || entity === "diff:staged";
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
    const state = git;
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
      git?.indexTree,
      content?.modified.mtime,
      git?.head,
    ],
    enabled: inspectHunks && visible && !!hunkMode && !!content && !collapsed,
    queryFn: () =>
      api<Diff>("git/preview", {
        repo,
        path: file.path,
        mode: staged ? "staged" : "unstaged",
        expectedHead: git?.head,
        expectedBranch: git?.branch,
        expectedIndex: git?.indexTree,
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
          {git && (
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
          <button aria-label={(collapsed ? msg("Expand ") : msg("Collapse ")) + file.path} aria-expanded={!collapsed} onClick={() => toggle(file.path)}>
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
            <button onClick={() => load(file.path)}>{msg("Large diff · Load changes")}</button>
          ) : read.error ? (
            <RefreshButton variant="ghost" size="xs" pending={read.isFetching} onRefresh={() => read.refetch()}>
              {read.error.message}{msg(" · Retry")}</RefreshButton>
          ) : preview ? (
            <ScrollPreview
              content={content}
              split={split}
              visible={visible}
              prepare={!ready && (scrolling || !first)}
              fitted={fittedFiles.has(file)}
            />
          ) : loading ? (
            <div aria-busy="true" className="diff-section-body diff-placeholder" />
          ) : image ? (
            <ImageDiffViewer
              original={content.original}
              modified={content.modified}
              filePath={file.path}
              workspaceId={ws}
              sideBySide={split}
              layout="intrinsic"
            />
          ) : binary ? (
            <p>{msg("Binary file")}</p>
          ) : (
            <div className="diff-section-body">
              <DiffSurface
                fit
                onEditor={(editor) => {
                  if (editor) fittedFiles.add(file);
                }}
                path={file.path}
                split={split}
                notes={notes}
                whitespace={whitespace}
                hunks={hunkButtons}
                original={content.original.content}
                modified={content.modified.content}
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
          {(!loading || (large && !force) || read.isError) && notes.map((n) => (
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
});
