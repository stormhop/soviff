import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { fileSectionQuery } from "./file-section-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Columns2, FileText, ListTree, Minus, MoreHorizontal, Plus, Rows2, Save, Undo2 } from "lucide-react";
import Markdown from "react-markdown";
import type { Note } from "./review";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import type { Diff, FileEntry } from "../../entities/diff/model/types";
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
import { DiffSurface, type Anchor } from "../editor/DiffSurface";
import { tabFileDocument } from "../editor/document";
import { apply } from "../../entities/workspace-layout/model/tabs-store";
import type { monaco } from "../editor/monaco";
import { openSidebarTab } from "../right-sidebar/tabs";
import { fileDiffHeaderSuffix, isEditableFileDiffScope, parseFileDiffEntity } from "./file-diff-entity";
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
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const [error, fail] = useState("");
  const [applying, setApplying] = useState(false);
  const [inspectHunks, showHunks] = useState(false);
  const [anchor, setAnchor] = useState<Anchor>();
  const [body, write] = useState("");
  const [reply, setReply] = useState("");
  const notesQuery = useQuery({
    queryKey: ["diff-comments", ws, scope],
    queryFn: () => api<Note[]>("diff/comments", { workspaceId: ws, entityId: scope }),
  });
  const notes = (notesQuery.data ?? []).filter((n) => n.path === path);
  async function change(action: string, comment: Partial<Note>) {
    try {
      await api("diff/comment", { workspaceId: ws, entityId: scope, action, comment });
      await qc.invalidateQueries({ queryKey: ["diff-comments", ws, scope] });
      write("");
      setAnchor(undefined);
      setReply("");
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  }
  const files = useQuery({
    queryKey: ["combined-diff", ws, scope, "files"],
    queryFn: ({ signal }) => api<FileEntry[]>("diff/files", { workspaceId: ws, entityId: scope }, signal),
  });
  const file = files.data?.find((f) => f.path === path);
  const read = useQuery(fileSectionQuery(ws,scope,path,file?.previousPath));
  const gitlink = !!(file?.submodule || read.data?.original.gitlink || read.data?.modified.gitlink);
  const editable = isEditableFileDiffScope(scope) && !gitlink && file?.status !== "D";
  const mutable = scope === "diff:working" || scope === "diff:staged" || scope === "diff:unstaged";
  const git = useGitStateQuery(repo, mutable);
  const staged = scope === "diff:staged" || (mutable && getFileStageState(git.data, path) === "full");
  const hunks = useQuery({
    queryKey: ["diff-hunks", repo, scope, path, git.data?.indexTree, read.data?.modified.mtime, git.data?.head],
    enabled: inspectHunks && mutable && !!git.data && !!read.data && !read.data.modified.binary,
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
  async function act(action: "stage" | "discard" | "hunk", index?: number, hash?: string) {
    const state = git.data;
    if (!state || applying) return;
    fail("");
    setApplying(true);
    try {
      if (action === "discard") {
        const expected = { repo, path, expectedIndex: state.indexTree, expectedHead: state.head, expectedBranch: state.branch };
        const preview = await api<Diff>("git/preview", { ...expected, mode: "unstaged" });
        if (!(await confirmAction({ title: msg("Discard changes to ") + path + "?", description: msg("This cannot be undone."), confirmLabel: msg("Discard"), destructive: true })))
          return;
        await api("git/discard-file", { ...expected, workspaceId: ws, hash: preview.hash });
      } else if (action === "hunk")
        await stageOrUnstageHunk({ repo, path, hunkIndex: index!, hash, mode: staged ? "staged" : "unstaged", gitState: state });
      else await stageOrUnstageFile({ repo, path, unstage: staged, gitState: state });
      invalidateRepoQueries(repo);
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
    invalidateRepoQueries(repo);
    await qc.invalidateQueries({ queryKey: ["combined-diff", ws] });
  }
  useEffect(() => {
    if (tab.isPreview && document.dirty)
      apply(ws, { type: "patch", id: tab.id, patch: { isPreview: false } });
  }, [tab, document.dirty, ws]);
  useEffect(() => {
    if (!editable) return;
    void document.refresh();
    const changed = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.workspaceId === ws && detail.paths?.some((item: string) => item === "." || item === path || path.startsWith(item + "/")))
        void document.refresh();
    };
    window.addEventListener("workspace-fs-changed", changed);
    return () => window.removeEventListener("workspace-fs-changed", changed);
  }, [document, ws, path, editable]);
  useEffect(() => {
    if (editable && file && !read.isStale && read.data?.modified) document.seed(read.data.modified);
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
  const form = (
    <textarea
      aria-label={msg("Review note")}
      autoFocus
      className="min-h-16 w-full resize-y rounded-md border border-input bg-transparent px-2 py-1.5 text-xs outline-none focus-visible:border-ring"
      value={body}
      onChange={(e) => write(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setAnchor(undefined);
          setReply("");
        }
        if (e.key === "Enter" && !e.shiftKey && body.trim()) {
          e.preventDefault();
          void change(reply ? "reply" : "add", reply ? { id: reply, body } : { ...anchor, path, body });
        }
      }}
    />
  );
  const content = read.data;
  const changeCount = (file?.added ?? 0) + (file?.deleted ?? 0);
  const canOpen = file?.status !== "D" && !gitlink;
  const slash = path.lastIndexOf("/");
  return (
    <section className="file-editor" data-file-diff={path} data-editable={editable}>
      <header className="editor-header editor-toolbar">
        <div className="editor-header-text">
          <button
            type="button"
            className="editor-header-path"
            aria-label={msg("Copy path ") + path}
            onClick={() => void navigator.clipboard.writeText(path).catch(() => undefined)}
          >
            <span className="editor-header-path-prefix">{(repo ? repo.replace(/\/$/, "") + "/" : "") + path.slice(0, slash + 1)}</span>
            <span className="editor-header-path-file">{path.slice(slash + 1)}</span>
            <span className="editor-header-path-prefix ml-1">({fileDiffHeaderSuffix(scope)})</span>
          </button>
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
          <button type="button" className={iconButton} aria-label={msg("Previous change")} disabled={changeCount === 0} onClick={() => editor.current?.goToDiff("previous")}>
            <ArrowUp size={14} />
          </button>
        </Hint>
        <Hint label={msg("Next change")} keys="F7">
          <button type="button" className={iconButton} aria-label={msg("Next change")} disabled={changeCount === 0} onClick={() => editor.current?.goToDiff("next")}>
            <ArrowDown size={14} />
          </button>
        </Hint>
        {mutable && git.data && (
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
      {editable && document.error && <div role="alert" className="editor-toolbar">{document.error}</div>}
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
      ) : files.data && !file ? (
        <p className="p-3 text-xs text-muted-foreground">{msg("No changes in ")}{path}.</p>
      ) : !content || (editable && document.loading) ? (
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
          hunks={hunkButtons}
          original={content.original.content}
          modified={editable ? document.model.getValue() : content.modified.content}
          modifiedModel={editable ? document.model : undefined}
          editable={editable}
          collapseUnchanged={false}
          revealLine={tab.location?.line}
          notes={notes}
          onNote={(a) => {
            setAnchor(a);
            setReply("");
            write("");
          }}
          onEditor={(ed) => (editor.current = ed)}
        />
      )}
      {(anchor || notes.length > 0) && (
        <div className="max-h-[40%] shrink-0 overflow-y-auto border-t border-border px-3 py-2 text-xs">
          {anchor && (
            <div className="review-note space-y-1">
              <b>{msg("Line ")}{anchor.start}</b>
              {form}
            </div>
          )}
          {notes.map((n) => (
            <div key={n.id} className="review-note space-y-1 py-1" tabIndex={-1} data-note-id={n.id}>
              <b>{msg("Line ")}{n.start}
                {n.end !== n.start ? "–" + n.end : ""}
              </b>{" "}
              <span className="text-muted-foreground">{n.outdated ? msg("Outdated") : n.status === "sent" ? msg("Sent") : ""}</span>
              {n.status !== "resolved" && <Markdown>{n.body}</Markdown>}
              <div className="flex gap-2">
                <button className="text-muted-foreground hover:text-foreground" onClick={() => void change(n.status === "resolved" ? "reopen" : "resolve", { id: n.id })}>
                  {n.status === "resolved" ? msg("Reopen") : msg("Resolve")}
                </button>
                <button
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setReply(n.id);
                    setAnchor(undefined);
                    write("");
                  }}
                >
                  {msg("Reply")}
                </button>
                <button className="text-muted-foreground hover:text-foreground" onClick={() => void change("delete", { id: n.id })}>{msg("Delete")}</button>
              </div>
              {reply === n.id && form}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
