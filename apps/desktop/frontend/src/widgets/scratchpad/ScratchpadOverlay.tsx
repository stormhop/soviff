import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { FilePlus2, FileText, FolderOpen, NotebookPen, X } from "lucide-react";
import type { Workspace } from "../../entities/workspace/model/generated-workspace";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import {
  apply,
  currentLayout,
  loadLayout,
  makeTab,
} from "../../entities/workspace-layout/model/tabs-store";
import { openSettingsScreen } from "../../entities/workspace/model/workspace-actions";
import { api } from "../../shared/api/client";
import { useProvidersQuery } from "../../shared/api/query-client";
import { msg } from "../../shared/i18n/use-translate";
import { Hint } from "../../shared/ui/Hint";
import { NativeChatView } from "../native-chat/view/NativeChatView";
import { WorkspaceTabs, type ChatPaneActions } from "../tab-group/WorkspaceTabs";
import "./scratchpad.css";

type ScratchpadFile = {
  path: string;
  directory: boolean;
};

const setupAgent = (id?: string) => openSettingsScreen("agents", id);
const lockedReview = () => {};

function ScratchpadChat({
  threadId,
  focused,
  paneActions,
  workspacePath,
  providers,
  visible,
}: {
  threadId: string;
  focused: boolean;
  paneActions: ChatPaneActions;
  workspacePath: string;
  providers: ReturnType<typeof useProvidersQuery>["data"];
  visible: boolean;
}) {
  return (
    <NativeChatView
      threadId={threadId}
      focused={focused}
      paneActions={paneActions}
      repo={workspacePath}
      visible={visible}
      providers={providers ?? []}
      onSetup={setupAgent}
      onReview={lockedReview}
    />
  );
}

export function ScratchpadOverlay() {
  const enabled = useSettingsStore((s) => s.settings.scratchpadEnabled);
  const open = useWorkspaceStore((s) => s.scratchpadOpen) && enabled;
  const width = useWorkspaceStore((s) => s.scratchpadWidth);
  const setOpen = useWorkspaceStore((s) => s.setScratchpadOpen);
  const setWidth = useWorkspaceStore((s) => s.setScratchpadWidth);
  const setToast = useWorkspaceStore((s) => s.setToast);
  const { data: providers } = useProvidersQuery();
  const providersList = useMemo(() => providers ?? [], [providers]);

  const [mounted, setMounted] = useState(false);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [loadError, setLoadError] = useState("");
  const [filesOpen, setFilesOpen] = useState(false);
  const [files, setFiles] = useState<ScratchpadFile[]>([]);
  const [resizing, setResizing] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && !mounted) setMounted(true);
  }, [open, mounted]);

  useEffect(() => {
    if (!mounted || workspace) return;
    let active = true;
    setLoadError("");
    api<Workspace>("scratchpad/open", {})
      .then((ws) => {
        if (!active) return;
        setWorkspace(ws);
        void loadLayout(ws.id).catch(() => undefined);
      })
      .catch((error) => {
        if (active) setLoadError(String(error));
      });
    return () => {
      active = false;
    };
  }, [mounted, workspace]);

  const refreshFiles = useCallback(async () => {
    if (!workspace) return;
    try {
      const list = await api<ScratchpadFile[]>("fs/list", { workspaceId: workspace.id, dir: "" });
      setFiles((list ?? []).filter((entry) => !entry.directory));
    } catch {
      setFiles([]);
    }
  }, [workspace]);

  useEffect(() => {
    if (open && filesOpen && workspace) void refreshFiles();
  }, [open, filesOpen, workspace, refreshFiles]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('[role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]')) return;
      setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  const activeGroup = () => {
    if (!workspace) return "main";
    const current = currentLayout(workspace.id);
    return current?.activeGroupId || current?.groups[0]?.id || "main";
  };

  const openNote = async () => {
    if (!workspace) return;
    try {
      const created = await api<{ path: string }>("scratchpad/note/create", {});
      apply(workspace.id, {
        type: "open",
        tab: makeTab(workspace.id, activeGroup(), "editor", created.path, created.path),
      });
      if (filesOpen) void refreshFiles();
    } catch (error) {
      setToast(String(error));
    }
  };

  const openExistingFile = (filePath: string) => {
    if (!workspace) return;
    const label = filePath.split("/").at(-1) || filePath;
    const existing = currentLayout(workspace.id)?.tabs.find(
      (tab) => tab.contentType === "editor" && tab.entityId === filePath,
    );
    if (existing) {
      apply(workspace.id, { type: "focus", group: existing.groupId, id: existing.id });
      return;
    }
    apply(workspace.id, {
      type: "open",
      tab: makeTab(workspace.id, activeGroup(), "editor", filePath, label),
    });
  };

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panelRef.current?.getBoundingClientRect().width ?? width;
    const maxWidth = Math.max(420, window.innerWidth - 36);
    let nextWidth = startWidth;
    setResizing(true);
    const onMove = (move: PointerEvent) => {
      nextWidth = Math.max(380, Math.min(maxWidth, Math.round(startWidth + (startX - move.clientX))));
      if (panelRef.current) panelRef.current.style.width = `${nextWidth}px`;
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setResizing(false);
      setWidth(nextWidth);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  if (!mounted) return null;

  return (
    <div className="scratchpad-layer" hidden={!open} data-scratchpad-open={open || undefined}>
      <div className="scratchpad-backdrop" onClick={() => setOpen(false)} />
      <section
        ref={panelRef}
        className="scratchpad-panel"
        role={open ? "dialog" : undefined}
        aria-label={msg("Scratchpad")}
        style={{ width }}
      >
        <div
          className="scratchpad-resizer"
          data-resizing={resizing || undefined}
          onPointerDown={startResize}
        />
        <header className="scratchpad-head">
          <div className="scratchpad-title">
            <NotebookPen size={14} />
            <span>{msg("Scratchpad")}</span>
          </div>
          <div className="scratchpad-actions">
            <Hint label={msg("New note")}>
              <button
                type="button"
                className="scratchpad-icon-btn"
                aria-label={msg("New note")}
                onClick={() => void openNote()}
              >
                <FilePlus2 size={14} />
              </button>
            </Hint>
            <Hint label={msg("Scratchpad files")}>
              <button
                type="button"
                className="scratchpad-icon-btn"
                aria-label={msg("Scratchpad files")}
                aria-pressed={filesOpen}
                onClick={() => setFilesOpen((v) => !v)}
              >
                <FolderOpen size={14} />
              </button>
            </Hint>
            <Hint label={msg("Close scratchpad")}>
              <button
                type="button"
                className="scratchpad-icon-btn"
                aria-label={msg("Close scratchpad")}
                onClick={() => setOpen(false)}
              >
                <X size={15} />
              </button>
            </Hint>
          </div>
        </header>
        <div className="scratchpad-body">
          {filesOpen && (
            <aside className="scratchpad-files" aria-label={msg("Scratchpad files")}>
              <div className="scratchpad-files-head">
                <span>{msg("Scratchpad files")}</span>
              </div>
              <div className="scratchpad-files-list">
                {files.length === 0 ? (
                  <div className="scratchpad-files-empty">{msg("No files in scratchpad yet")}</div>
                ) : (
                  files.map((entry) => (
                    <button
                      key={entry.path}
                      type="button"
                      className="scratchpad-file-row"
                      onClick={() => openExistingFile(entry.path)}
                    >
                      <FileText size={13} />
                      <span>{entry.path}</span>
                    </button>
                  ))
                )}
              </div>
            </aside>
          )}
          <div className="scratchpad-surface">
            {loadError ? (
              <div className="scratchpad-error">
                <p>{loadError}</p>
              </div>
            ) : workspace ? (
              <WorkspaceTabs
                isolated
                workspaceId={workspace.id}
                path={workspace.path}
                agents={providersList}
                renderChat={(id, focused, paneActions) => (
                  <ScratchpadChat
                    threadId={id}
                    focused={focused}
                    paneActions={paneActions}
                    workspacePath={workspace.path}
                    providers={providersList}
                    visible={open}
                  />
                )}
              />
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
