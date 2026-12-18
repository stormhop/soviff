import { isAbsoluteFilePath } from "../../shared/lib/local-path";
import { msg } from "../../shared/i18n/use-translate";
import { useEditorCursor } from "./cursor";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { chrome, monaco, observeLayout } from "./monaco";
import { editorTypography } from "./typography";
import { FileDocument } from "./document";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
const viewKey = (ws: string, id: string) => JSON.stringify([ws, id]);
const views = new Map<string, monaco.editor.ICodeEditorViewState>();
export function CodeView({
  doc,
  id,
  line,
}: {
  doc: FileDocument;
  id: string;
  line?: number;
}) {
  const host = useRef<HTMLDivElement>(null),
    editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const settings = useSettingsStore((s) => s.settings);
  const large = (doc.disk?.size || 0) > 5 * 1024 * 1024 || doc.model.getLineCount() > 50000;
  const appearance = useMemo<monaco.editor.IEditorOptions>(() => ({
    ...editorTypography(settings, "editor"),
    wordWrap: settings.editorWordWrap ? "on" : "off",
    minimap: { enabled: !large && settings.editorMinimap },
    folding: !large,
  }), [large, settings.editorWordWrap, settings.editorMinimap, settings.editorFont, settings.terminalFont, settings.codeFontSize]);
  useLayoutEffect(() => {
    editor.current?.updateOptions(appearance);
  }, [appearance]);
  useEffect(() => {
    const node = host.current!;
    const ed = monaco.editor.create(node, {
      ...chrome,
      ...appearance,
      model: doc.model,
      readOnly: isAbsoluteFilePath(doc.path),
      automaticLayout: false,
      scrollBeyondLastLine: false,
      padding: { top: 6, bottom: 8 },
    });
    editor.current = ed;
    ed.restoreViewState(views.get(viewKey(doc.workspaceId, id)) || null);
    const save = ed.addAction({
      id: "save",
      label: msg("Save file"),
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => doc.save(),
    });
    const wrap = ed.addAction({
      id: "wrap",
      label: msg("Word wrap"),
      keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.KeyZ],
      run: () =>
        void useSettingsStore.getState().updateSettings({
          editorWordWrap: !useSettingsStore.getState().settings.editorWordWrap,
        }),
    });
    let timer: ReturnType<typeof setTimeout>;
    const cursor=ed.onDidChangeCursorPosition(e=>{clearTimeout(timer);timer=setTimeout(()=>useEditorCursor.setState({tab:id,line:e.position.lineNumber}),250)});
    const stop = observeLayout(node, ed);
    return () => {
      const state = ed.saveViewState();
      if (state) {
        const key = viewKey(doc.workspaceId, id);
        views.delete(key);
        views.set(key, state);
        if (views.size > 128) views.delete(views.keys().next().value!);
      }
      clearTimeout(timer);cursor.dispose();
      stop();
      save.dispose();
      wrap.dispose();
      ed.dispose();
      editor.current = null;
    };
  }, [doc, id]);
  useEffect(() => {
    if (line) {
      editor.current?.setPosition({ lineNumber: line, column: 1 });
      editor.current?.revealLineInCenter(line);
    }
  }, [line]);
  return <div className="editor-surface" ref={host} />;
}
