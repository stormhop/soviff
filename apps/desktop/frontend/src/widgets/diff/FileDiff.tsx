import { copyText } from "../../shared/lib/clipboard";
import { offerDiscardUndo } from "../../features/git-index/model/discard-undo";
import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { diffFilesQuery, fileSectionQuery } from "./file-section-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Columns2, FileText, ListTree, Minus, MoreHorizontal, Plus, Rows2, Save, Undo2 } from "lucide-react";
import type { Note } from "./review";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import type { Diff } from "../../entities/diff/model/types";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { api } from "../../shared/api/client";
import { invalidateRepoQueries, useGitStateQuery } from "../../shared/api/query-client";
import { getFileStageState, stageOrUnstageFile, stageOrUnstageHunk } from "../../features/git-index/model/git-index";
import { Hint } from "../../shared/ui/Hint";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { DiffSurface } from "../editor/DiffSurface";
import { ConflictToolbar } from "./ConflictToolbar";
import { DeletedFile, MissingFileBanner } from "../editor/MissingFile";
import { Button } from "../../shared/ui/button";
import { createNoteDrafts, useDiffNotes } from "./use-diff-notes";
import { followFile } from "./follow-file-diff";
import { tabFileDocument } from "../editor/document";
import { apply } from "../../entities/workspace-layout/model/tabs-store";
import type { monaco } from "../editor/monaco";
import { openSidebarTab } from "../right-sidebar/tabs";
import { isEditableFileDiffScope, parseFileDiffEntity } from "./file-diff-entity";
import { fileExtension, isImageExt, isImageMime, isPdfExt, isPdfMime, mimeTypeForFile } from "../editor/file-types";
import { ImageDiffViewer } from "./ImageDiffViewer";
import { OpenDefaultAppButton } from "../editor/OpenDefaultAppButton";
import "../editor/editor.css";
import "./diff.css";

const iconButton =
  "flex-shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-muted-foreground";

export default function FileDiff({ tab, repo }: { tab: Tab; repo: string }) {
  const language = useLanguage();
  const parsed = parseFileDiffEntity(tab.entityId)!;
  const { scope, path } = parsed;
  const ws = tab.worktreeId;
  const document = tabFileDocument(tab.id, ws, path, isEditableFileDiffScope(scope));
  useSyncExternalStore(document.subscribe, document.snapshot);
  const qc = useQueryClient();
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const split = settings.gitFileDiffLayout === "split";
  const [editor, setEditor] = useState<monaco.editor.IStandaloneDiffEditor | null>(null);
  const [error, fail] = useState("");
  const [applying, setApplying] = useState(false);
  const [inspectHunks, showHunks] = useState(false);
  const notesQuery = useQuery({
    queryKey: ["diff-comments", ws, scope],
    queryFn: () => api<Note[]>("diff/comments", { workspaceId: ws, entityId: scope }),
  });
  const notes = useMemo(() => (notesQuery.data ?? []).filter((n) => n.path === path), [notesQuery.data, path]);
  const drafts = useMemo(createNoteDrafts, [ws, path]);
  const review = useDiffNotes(ws, scope, path, notes, split, fail, drafts);
  const files = useQuery(diffFilesQuery(ws, scope));
  const file = files.data?.find((f) => f.path === path);
  const read = useQuery(fileSectionQuery(ws,scope,path,file?.previousPath));
  const gitlink = !!(file?.submodule || read.data?.original.gitlink || read.data?.modified.gitlink);
  const mutable = scope === "diff:working" || scope === "diff:staged" || scope === "diff:unstaged";
  const git = useGitStateQuery(repo, mutable);
  const conflict = mutable && git.data?.conflictFiles && Object.hasOwn(git.data.conflictFiles, path)
    ? git.data.conflictFiles[path] : undefined;
  const unmerged = !!conflict || file?.status === "U";
  const editable = isEditableFileDiffScope(scope) && !gitlink && file?.status !== "D" && !conflict?.missing;
  const missing = !!files.data && !file && !files.isFetching;
  useEffect(() => {
    if (!git.data || git.isFetching) return;
    let cancelled = false;
    void followFile(tab, repo, git.data, missing, () => cancelled);
    return () => { cancelled = true; };
  }, [tab, repo, missing, git.data, git.isFetching, document.dirty]);
  const unsaved = editable && document.dirty;
  const deletedFromDisk = mutable && !unsaved && !!git.data?.staged.some((f) => f.path === path && f.status !== "D") &&
    git.data.unstaged.some((f) => f.path === path && f.status === "D");
  const gone = useQuery({
    queryKey: ["combined-diff", ws, "missing", path],
    enabled: missing && mutable && !unsaved,
    queryFn: ({ signal }) => api("fs/read", { workspaceId: ws, path, mode: "prefetch" }, signal)
      .then(() => false, (e) => (e as { code?: string }).code === "file_missing"),
  });
  const staged = scope === "diff:staged" || (mutable && getFileStageState(git.data, path) === "full");
  const hunks = useQuery({
    queryKey: ["diff-hunks", repo, scope, path, git.data?.indexTree, read.data?.modified.mtime, git.data?.head],
    enabled: inspectHunks && !unmerged && mutable && !!git.data && !!read.data && !read.data.modified.binary,
    queryFn: () =>
      api<Diff>("git/preview", {
        repo,
        path,
        mode: staged ? "staged" : "unstaged",
        expectedHead: git.data?.head,
        expectedBranch: git.data?.branch,
        expectedIndex: git.data?.indexTree,
      }),
  });
  async function act(action: "stage" | "unstage" | "discard" | "restore" | "hunk", index?: number, hash?: string) {
    const state = git.data;
    if (!state || applying) return;
    fail("");
    setApplying(true);
    try {
      if (action === "discard") {
        const expected = { repo, path, expectedIndex: state.indexTree, expectedHead: state.head, expectedBranch: state.branch };
        const preview = await api<Diff>("git/preview", { ...expected, mode: "unstaged" });
        if (!(await confirmAction({ title: msg("Discard changes to ") + path + "?", confirmLabel: msg("Discard"), destructive: true })))
          return;
        const token = await api<string>("git/discard-file", { ...expected, workspaceId: ws, hash: preview.hash });
        offerDiscardUndo(repo, ws, token);
      } else if (action === "restore") {
        const expected = { repo, path, expectedIndex: state.indexTree, expectedHead: state.head, expectedBranch: state.branch };
        const preview = await api<Diff>("git/preview", { ...expected, mode: "unstaged" });
        await api<string>("git/discard-file", { ...expected, workspaceId: ws, hash: preview.hash });
      } else if (action === "hunk")
        await stageOrUnstageHunk({ repo, path, hunkIndex: index!, hash, mode: staged ? "staged" : "unstaged", gitState: state });
      else if (unmerged) {
        await document.save();
        if (document.dirty || document.external || document.error || document.missing || !document.disk) return;
        await stageOrUnstageFile({ repo, path, unstage: false, gitState: state, expectedMtime: document.disk.mtime });
      } else await stageOrUnstageFile({ repo, path, unstage: staged || action === "unstage", gitState: state });
      void invalidateRepoQueries(repo);
      await qc.invalidateQueries({ queryKey: ["combined-diff", ws] });
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(false);
    }
  }
  const run = useRef(act);
  run.current = act;
  async function save() {
    await document.save();
    void invalidateRepoQueries(repo);
    await qc.invalidateQueries({ queryKey: ["combined-diff", ws] });
  }
  useEffect(() => {
    if (tab.isPreview && document.dirty)
      apply(ws, { type: "patch", id: tab.id, patch: { isPreview: false } });
  }, [tab, document.dirty, ws]);
  useEffect(() => {
    if (!editable) return;
    if (!document.loading) void document.refresh();
    const changed = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.workspaceId === ws && detail.paths?.some((item: string) => item === "." || item === path || path.startsWith(item + "/")))
        void document.refresh();
    };
    window.addEventListener("workspace-fs-changed", changed);
    return () => window.removeEventListener("workspace-fs-changed", changed);
  }, [document, ws, path, editable]);
  useEffect(() => {
    if (!editable || !file || !read.data?.modified || read.isStale) return;
    if (read.data.modified.binary) return;
    document.seed(read.data.modified);
  }, [document, editable, file, read.data?.modified, read.isStale]);
  const hunkButtons = useMemo(() => {
    const preview = hunks.data;
    if (applying || !inspectHunks || !preview?.canSelectHunks) return;
    return preview.lines
      .filter((line) => line.kind === "hunk")
      .map((line, i) => ({
        line: Number(/\+(\d+)/.exec(line.text)?.[1] || 1),
        label: (scope === "diff:staged" ? msg("Unstage") : msg("Stage")) + msg(" hunk ") + (i + 1),
        apply: () => void run.current("hunk", i, preview.hash),
      }));
  }, [language, hunks.data, scope, applying, inspectHunks]);
  const content = read.data;
  const changeCount = (file?.added ?? 0) + (file?.deleted ?? 0);
  const canOpen = file?.status !== "D" && !gitlink && !conflict?.missing;
  const slash = path.lastIndexOf("/");
  return (
    <section className="file-editor" data-file-diff={path} data-editable={editable}>
      <header className="editor-header editor-toolbar">
        <div className="editor-header-text">
          <button
            type="button"
            className="editor-header-path"
            aria-label={msg("Copy path ") + path}
            onClick={() => void copyText(path).catch(() => undefined)}
          >
            <span className="editor-header-path-prefix">{path.slice(0, slash + 1)}</span>
            <span className="editor-header-path-file">{path.slice(slash + 1)}</span>
          </button>
          <span className="editor-header-mode">{msg("(diff)")}</span>
        </div>
        <Hint label={msg("Open file tab")}>
          <button
            type="button"
            className={iconButton}
            aria-label={msg("Open file")}
            disabled={!canOpen}
            onClick={() => void openSidebarTab(ws, "editor", path, path.slice(slash + 1))}
          >
            <FileText size={14} />
          </button>
        </Hint>
        {editable && document.dirty && <Hint label={msg("Save")}>
          <button type="button" className={iconButton} aria-label={msg("Save")} disabled={!!document.external} onClick={() => void save()}>
            <Save size={14} />
          </button>
        </Hint>}
        <Hint label={split ? msg("Switch to inline diff") : msg("Switch to side-by-side diff")}>
          <button
            type="button"
            className={iconButton}
            aria-label={split ? msg("Switch to inline diff") : msg("Switch to side-by-side diff")}
            onClick={() => void updateSettings({ gitFileDiffLayout: split ? "unified" : "split" })}
          >
            {split ? <Rows2 size={14} /> : <Columns2 size={14} />}
          </button>
        </Hint>
        <Hint label={msg("Previous change")} keys="shift,F7">
          <button type="button" className={iconButton} aria-label={msg("Previous change")} disabled={changeCount === 0} onClick={() => editor?.goToDiff("previous")}>
            <ArrowUp size={14} />
          </button>
        </Hint>
        <Hint label={msg("Next change")} keys="F7">
          <button type="button" className={iconButton} aria-label={msg("Next change")} disabled={changeCount === 0} onClick={() => editor?.goToDiff("next")}>
            <ArrowDown size={14} />
          </button>
        </Hint>
        {mutable && git.data && !unmerged && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className={iconButton} aria-label={msg("More diff actions")} disabled={applying}>
                <MoreHorizontal size={14} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void act("stage")}>
                {staged ? <Minus /> : <Plus />}
                {staged ? msg("Unstage file") : msg("Stage file")}
              </DropdownMenuItem>
              {!staged && (
                <DropdownMenuItem variant="destructive" onSelect={() => void act("discard")}>
                  <Undo2 />{msg("Discard changes")}</DropdownMenuItem>
              )}
              {!gitlink && !read.data?.modified.binary && (
                <DropdownMenuItem onSelect={() => showHunks(!inspectHunks)}>
                  <ListTree />
                  {inspectHunks ? msg("Hide hunk actions") : msg("Show hunk actions")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      {conflict && editable && !document.loading && content && !content.original.binary && !content.modified.binary && (
        <ConflictToolbar
          key={path}
          editor={editor?.getModifiedEditor() ?? null}
          model={document.model}
          disabled={applying || !!document.external || document.missing || !!document.error}
          resolve={() => void act("stage")}
        />
      )}
      {editable && document.error && <div role="alert" className="editor-toolbar">{document.error}</div>}
      {unsaved && <MissingFileBanner doc={document} tab={tab} onSave={() => void save()} />}
      {deletedFromDisk && (
        <div className="editor-toolbar" role="status">
          <span className="min-w-0 flex-1">{msg("File deleted from disk but still staged. A commit will include it.")}</span>
          <Button size="xs" variant="outline" disabled={applying} onClick={() => void act("unstage")}>{msg("Unstage")}</Button>
          <Button size="xs" variant="outline" disabled={applying} onClick={() => void act("restore")}>{msg("Restore file")}</Button>
        </div>
      )}
      {editable && document.external && (
        <div className="editor-toolbar" role="alert">
          <strong>{msg("File changed on disk")}</strong>
          <button onClick={() => document.accept(document.external!)}>{msg("Reload")}</button>
          <button onClick={() => document.keep()}>{msg("Keep mine")}</button>
        </div>
      )}
      {error && (
        <div className="editor-toolbar" role="alert">
          {error}
        </div>
      )}
      {files.error || read.error ? (
        <p role="alert" className="p-3 text-xs text-muted-foreground">
          {(files.error || read.error)!.message}
        </p>
      ) : files.data && !file && !unsaved ? (
        mutable && (files.isFetching || gone.isPending) ? <div aria-busy="true" className="p-3" /> :
        gone.data ? <DeletedFile tab={tab} /> :
        <p className="p-3 text-xs text-muted-foreground">{msg("No changes in ")}{path}.</p>
      ) : !content || (editable && document.loading && !content.modified.binary) ? (
        <div aria-busy="true" className="p-3" />
      ) : content.original.binary || content.modified.binary ? (
        (() => {
          const ext = fileExtension(path);
          const mime = mimeTypeForFile(
            path,
            content.modified.mimeType || content.modified.imageType || content.original.mimeType || content.original.imageType,
          );
          if (isImageExt(ext) || isImageMime(mime) || isPdfExt(ext) || isPdfMime(mime)) {
            return (
              <ImageDiffViewer
                original={content.original}
                modified={content.modified}
                filePath={path}
                workspaceId={tab.worktreeId}
                sideBySide={split}
              />
            );
          }
          return (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <div className="space-y-2">
                <div className="text-sm font-medium text-foreground">{msg("Binary file changed")}</div>
                <div className="text-xs text-muted-foreground">{msg("Text diff is unavailable for this file.")}</div>
              </div>
              {content.modified.size > 0 && <OpenDefaultAppButton workspaceId={tab.worktreeId} path={path} />}
            </div>
          );
        })()
      ) : (
        <DiffSurface
          path={path}
          split={split}
          hunks={unmerged ? undefined : hunkButtons}
          original={content.original.content}
          modified={content.modified.content}
          modifiedModel={editable ? document.model : undefined}
          editable={editable}
          unmerged={unmerged}
          collapseUnchanged={false}
          revealLine={tab.location?.line}
          notes={notes}
          onNote={review.open}
          onEditor={(ed) => {
            setEditor(ed);
            review.setEditor(ed);
          }}
        />
      )}
      {review.cards}
    </section>
  );
}
