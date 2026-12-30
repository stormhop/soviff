import { copyText } from "../../shared/lib/clipboard";
import { MissingFileBanner } from "./MissingFile";
import { SkeletonCode } from "../../shared/ui/skeleton";
import { portablePath } from "../../shared/lib/local-path";
import { msg } from "../../shared/i18n/use-translate";
import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import { apply } from "../../entities/workspace-layout/model/tabs-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { tabDocument } from "./document";
import {
  fileExtension,
  isCsvExt,
  isMarkdownExt,
  isMermaidExt,
  isNotebookExt,
  isPreviewableExt,
  isSvgExt,
} from "./file-types";
import { requiresMarkdownSource } from "./markdown-mode";
import { CodeView } from "./CodeView";
import { DiffSurface } from "./DiffSurface";
import { Code, Eye, Pencil, Save } from "lucide-react";
import { Hint } from "../../shared/ui/Hint";
import { Button } from "../../shared/ui/button";
import "./editor.css";
const Viewers = lazy(() => import("./Viewers"));
const Rich = lazy(() => import("./Rich"));

class EditorViewBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { error: string }
> {
  state = { error: "" };
  static getDerivedStateFromError(error: unknown) {
    return { error: String(error) };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: "" });
    }
  }
  render() {
    if (this.state.error) {
      return (
        <div role="alert" className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
          {this.state.error}
        </div>
      );
    }
    return this.props.children;
  }
}
export default function Editor({ tab }: { tab: Tab }) {
  const doc = tabDocument(tab.id, tab.worktreeId, tab.entityId);
  useSyncExternalStore(doc.subscribe, doc.snapshot);
  const settings = useSettingsStore((s) => s.settings);
  const ext = fileExtension(tab.entityId);
  const externalLink = !!tab.location?.linkedFile;
  const markdown = isMarkdownExt(ext);
  const preview = isPreviewableExt(ext);
  const hasSourceToggle =
    markdown || isMermaidExt(ext) || isCsvExt(ext) || isSvgExt(ext) || isNotebookExt(ext);
  const [requestedMode, setMode] = useState(
    tab.location?.markdownPreview
      ? "Preview"
      : markdown
        ? settings.markdownView
        : preview
          ? "Preview"
          : "Source",
  );
  const markup = markdown && !externalLink && doc.disk && !doc.disk.binary
    ? doc.dirty ? doc.model.getValue() : doc.disk.content
    : "";
  const sourceOnly = useMemo(() => requiresMarkdownSource(ext, markup), [ext, markup]);
  const mode = requestedMode === "Rich" && sourceOnly ? "Source" : requestedMode;
  useEffect(() => {
    if (sourceOnly && requestedMode === "Rich") setMode("Source");
  }, [sourceOnly, requestedMode]);
  const [compare, setCompare] = useState(false);
  useEffect(() => {
    if (tab.location?.markdownPreview) setMode("Preview");
  }, [tab.location?.markdownPreview]);
  useEffect(() => {
    if (tab.isPreview && doc.dirty)
      apply(tab.worktreeId, {
        type: "patch",
        id: tab.id,
        patch: { isPreview: false },
      });
  }, [tab, doc.dirty]);
  useEffect(() => {
    const changed = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (
        d.workspaceId === tab.worktreeId &&
        d.paths.some(
          (p: string) =>
            p === "." || p === tab.entityId || tab.entityId.startsWith(p + "/"),
        )
      )
        void doc.refresh();
    };
    window.addEventListener("workspace-fs-changed", changed);
    void doc.refresh();
    return () => window.removeEventListener("workspace-fs-changed", changed);
  }, [doc, tab.worktreeId, tab.entityId]);
  useEffect(() => {
    doc.schedule();
  }, [settings.editorAutoSave, settings.editorAutoSaveDelayMs, doc]);
  const loadingView = (
    <SkeletonCode className="h-full" />
  );
  return (
    <section
      className="file-editor"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "s") {
          e.preventDefault();
          void doc.save();
        }
      }}
    >
      <header className="editor-header editor-toolbar">
        <div className="editor-header-text">
          <button type="button" className="editor-header-path" aria-label={msg("Copy path ") + tab.entityId}
            onClick={() => void copyText(tab.entityId).catch((error) => { doc.error = String(error); doc.changed(); })}>
            <span className="editor-header-path-prefix">{tab.entityId.slice(0, tab.entityId.lastIndexOf("/") + 1)}</span>
            <span className="editor-header-path-file">{portablePath(tab.entityId).split("/").pop()}</span>
          </button>
        </div>
        {hasSourceToggle && !doc.disk?.binary && <div role="group" aria-label={msg("Editor view")} className="flex overflow-hidden rounded-md border border-border">
          {(markdown && !externalLink && !sourceOnly ? ["Rich", "Source", "Preview"] : ["Source", "Preview"]).map((v) => {
            const Icon = v === "Rich" ? Pencil : v === "Source" ? Code : Eye;
            return <Hint key={v} label={msg(v)}><button aria-label={msg(v)} aria-pressed={mode === v}
              className="flex h-[23px] min-w-[24px] items-center justify-center px-2 text-muted-foreground hover:bg-accent aria-pressed:bg-foreground/10 aria-pressed:text-foreground"
              onClick={() => setMode(v)}><Icon className="size-3.5" /></button></Hint>;
          })}
        </div>}
        {doc.dirty && <Hint label={msg("Save")}><Button size="icon-xs" variant="ghost-muted" disabled={!!doc.external}
          aria-label={msg("Save")} onClick={() => void doc.save()}><Save className="size-3.5" /></Button></Hint>}
      </header>
      {sourceOnly && mode === "Source" && (
        <div className="px-3 py-1 text-xs text-muted-foreground" role="status">
          {msg("Rich editing is unavailable to preserve this file’s markup.")}
        </div>
      )}
      {doc.error && <div role="alert" className="editor-toolbar">{doc.error}</div>}
      <MissingFileBanner doc={doc} tab={tab} onSave={() => void doc.save()} />
      {doc.external && (
        <div className="editor-toolbar" role="alert">
          <strong>{msg("File changed on disk")}</strong>
          <button
            onClick={() => {
              doc.accept(doc.external!);
              setCompare(false);
            }}
          >
            {msg("Reload")}
          </button>
          <button
            onClick={() => {
              doc.keep();
              setCompare(false);
            }}
          >
            {msg("Keep mine")}
          </button>
          <button onClick={() => setCompare(!compare)}>{msg("Compare")}</button>
        </div>
      )}
      <EditorViewBoundary resetKey={`${tab.id}:${tab.entityId}:${mode}`}>
        <Suspense fallback={loadingView}>
          {doc.loading ? (
            loadingView
          ) : !doc.disk ? null : compare && doc.external ? (
            <DiffSurface
              path={doc.path}
              original={doc.external.content}
              modified={doc.model.getValue()}
              split
            />
          ) : mode === "Rich" && markdown && !externalLink ? (
            <Rich doc={doc} />
          ) : mode === "Preview" || doc.disk.binary ? (
            <Viewers doc={doc} ext={ext} />
          ) : (
            <CodeView doc={doc} id={tab.id} line={tab.location?.line} />
          )}
        </Suspense>
      </EditorViewBoundary>
    </section>
  );
}
