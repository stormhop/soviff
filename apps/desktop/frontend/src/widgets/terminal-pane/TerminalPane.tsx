import { portablePath } from "../../shared/lib/local-path";
import { msg } from "../../shared/i18n/use-translate";
import { LinkActionsMenu, type LinkMenu } from "../../shared/ui/LinkActionsMenu";
import { registerTerminalFileLinks } from "./links";
import { TerminalAccountSwitch } from "./TerminalAccountSwitch";
import TerminalSearch from "./TerminalSearch";
import { handleGlobalCommandKey } from "../../shared/commands/app-commands";
import { useEffect, useRef, useState } from "react";
import { osPlatform } from "../../app/platform";
import { api } from "../../shared/api/client";
import { disposePane, getPane } from "./pane";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import type { Tab } from "../../entities/workspace-layout/model/layout";
import {
  apply,
  currentLayout,
  makeTab,
} from "../../entities/workspace-layout/model/tabs-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import "./terminal.css";

export default function TerminalPane({
  tab,
  focused,
  visible = true,
  attached = false,
  onExit,
}: {
  tab: Tab;
  focused: boolean;
  visible?: boolean;
  attached?: boolean;
  onExit?: (code: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    field = useRef<HTMLInputElement>(null);
  const [search, showSearch] = useState(false),
    [status, setStatus] = useState(""),
    [exited, setExited] = useState(false),
    [generation, reload] = useState(0),
    [selection, select] = useState("");
  const [linkMenu, setLinkMenu] = useState<LinkMenu | null>(null);
  const [hoverLink, setHoverLink] = useState<string | null>(null);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const prefs = useSettingsStore((s) => s.settings);
  useEffect(() => {
    if (!focused) setLinkMenu(null);
  }, [focused]);
  useEffect(() => {
    const p = getPane(tab.entityId, tab.worktreeId);
    p.setVisible(visible);
    if (visible && focusedRef.current) p.term.focus();
  }, [tab.entityId, tab.worktreeId, visible]);
  useEffect(() => {
    const pane = getPane(tab.entityId,tab.worktreeId);
    let live = true,
      reported = false,
      detach = () => pane.park();
    setExited(pane.exitCode !== undefined);
    (attached
      ? Promise.resolve()
      : api("pty/open", {
          id: tab.entityId,
          workspaceId: tab.worktreeId,
          cwd: tab.location?.cwd,
          title: tab.label,
        })
    )
      .then(() => {
        if (!live || !host.current) return;
        pane.showLinkMenu = setLinkMenu;
        pane.notify = () => {
          setStatus(pane.status);
          if (pane.exitCode === undefined || reported) return;
          reported = true;
          setExited(true);
          exitRef.current?.(pane.exitCode);
        };
        setStatus(pane.status);
        const unmount = pane.mount(host.current);
        pane.setVisible(visibleRef.current);
        if (focusedRef.current && visibleRef.current) pane.term.focus();
        pane.connect();
        const links = registerTerminalFileLinks(pane.term, {
          getWorkspaceRoot: () =>
            useWorkspacesStore.getState().byId[tab.worktreeId]?.path,
          getCwd: () => pane.cwd ?? tab.location?.cwd,
          onHover: setHoverLink,
          onOpenFile: (file, line) => {
            apply(tab.worktreeId, {
              type: "open",
              tab: {
                ...makeTab(
                  tab.worktreeId,
                  tab.groupId,
                  "editor",
                  file,
                  portablePath(file).split("/").pop() || file,
                ),
                location: line ? { line } : undefined,
              },
            });
          },
        });
        const change = pane.term.onSelectionChange(() =>
          select(pane.term.getSelection()),
        );
        const title = pane.term.onTitleChange((title) => {
          if (title && !attached)
            apply(tab.worktreeId, {
              type: "patch",
              id: tab.id,
              patch: { generatedLabel: title },
            });
        });
        detach = () => {
          pane.showLinkMenu = () => {};
          links.dispose();
          change.dispose();
          title.dispose();
          pane.notify = () => {};
          unmount();
        };
      })
      .catch((e) => {
        if (live) setStatus(e instanceof Error ? msg(e.message) : String(e));
      });
    return () => {
      live = false;
      detach();
      if (attached) disposePane(tab.entityId);
    };
  }, [tab.id, tab.entityId, tab.worktreeId, generation, attached]);
  useEffect(() => {
    if (search) field.current?.focus();
  }, [search]);
  const pane = () => getPane(tab.entityId,tab.worktreeId);
  const chat = currentLayout(tab.worktreeId)?.tabs.find(
    (t) => t.contentType === "agent-session",
  );
  return (
    <div
      className="terminal-pane"
      onPasteCapture={(e) => {
        const file = Array.from(e.clipboardData.files).find((f) =>
          f.type.startsWith("image/"),
        );
        if (!file) return;
        e.preventDefault();
        e.stopPropagation();
        void fetch("/api/terminal/image", {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: file,
        })
          .then(async (r) => {
            const path = await r.json();
            if (!r.ok) throw Error(path.error);
            pane().term.paste(osPlatform === "win" ? `"${path}"` : "'" + path.replaceAll("'", "'\\''") + "'");
          })
          .catch((e) => setStatus(String(e)));
      }}
      style={{ opacity: focused ? 1 : prefs.terminalInactiveOpacity }}
      onMouseEnter={() => {
        if (prefs.terminalFocusMouse) pane().term.focus();
      }}
      onContextMenuCapture={(e) => {
        if (!prefs.terminalRightPaste || !host.current?.contains(e.target as Node)) return;
        e.preventDefault();
        e.stopPropagation();
        const { term } = pane();
        term.focus();
        void navigator.clipboard
          .readText()
          .then((text) => term.paste(text))
          .catch(() => setStatus(msg("Could not paste from the clipboard.")));
      }}
      onKeyDown={(e) => {
        if (prefs.terminalShortcutPolicy === "terminal-first")
          e.stopPropagation();
      }}
      onKeyDownCapture={(e) => {
        if ((e.metaKey || e.ctrlKey) && (e.key === "f" || e.code === "KeyF")) {
          e.preventDefault();
          e.stopPropagation();
          showSearch(true);
          field.current?.select();
          return;
        }
        if (
          e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.shiftKey &&
          (e.key === "ArrowUp" || e.key === "ArrowDown")
        ) {
          if (pane().jumpToCommand(e.key === "ArrowUp" ? -1 : 1)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
        }
        if (
          !search &&
          prefs.terminalShortcutPolicy === "soviff-first" &&
          !e.defaultPrevented &&
          handleGlobalCommandKey(e.nativeEvent)
        ) {
          e.stopPropagation();
          return;
        }
        if (e.key === "Escape" && search) {
          showSearch(false);
          pane().term.focus();
        }
      }}
    >
      {focused && linkMenu && <LinkActionsMenu menu={linkMenu} close={() => setLinkMenu(null)} />}
      {!attached && <TerminalAccountSwitch id={tab.entityId} workspaceId={tab.worktreeId} onRestart={() => {
        disposePane(tab.entityId);
        setStatus("");
        reload((v) => v + 1);
      }} />}
      <div className="terminal-mount" ref={host} />
      {search && <TerminalSearch isOpen inputRef={field} searchAddon={pane().search} onClose={() => {
        showSearch(false);
        pane().term.focus();
      }} />}
      {selection && chat && (
        <button
          className="terminal-context"
          onClick={() => {
            const s = useThreadsStore.getState(),
              t = s.threadsById[chat.entityId];
            if (t) {
              const d = s.getDraft(t.repo, t.id);
              s.setDraft(t.repo, t.id, {
                ...d,
                prompt: [d.prompt, selection].filter(Boolean).join("\n\n"),
              });
              apply(tab.worktreeId, {
                type: "focus",
                group: chat.groupId,
                id: chat.id,
              });
            }
          }}
        >
          {msg("Add to chat")}
        </button>
      )}
      {hoverLink && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 left-2 z-10 max-w-[80%] truncate rounded border border-border bg-popover/95 px-2 py-0.5 font-mono text-2xs text-popover-foreground shadow-xs"
        >
          {hoverLink}
        </div>
      )}
      {status && (
        <div role="status" className="terminal-status">
          {status}{" "}
          {!attached && exited && (
            <button
              onClick={() =>
                void api("pty/restart", { id: tab.entityId })
                  .then(() => {
                    disposePane(tab.entityId);
                    reload((v) => v + 1);
                  })
                  .catch((e) => setStatus(String(e)))
              }
            >
              {msg("Restart")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
