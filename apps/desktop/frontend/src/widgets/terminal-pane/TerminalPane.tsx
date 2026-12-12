import { msg } from "../../shared/i18n/use-translate";
import { LinkActionsMenu, type LinkMenu } from "../browser-pane/LinkActionsMenu";
import { TerminalAccountSwitch } from "./TerminalAccountSwitch";
import TerminalSearch from "./TerminalSearch";
import { handleGlobalCommandKey } from "../../shared/commands/app-commands";
import { useEffect, useRef, useState } from "react";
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
  attached = false,
  onExit,
}: {
  tab: Tab;
  focused: boolean;
  attached?: boolean;
  onExit?: (code: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    field = useRef<HTMLInputElement>(null);
  const [search, showSearch] = useState(false),
    [status, setStatus] = useState(""),
    [generation, reload] = useState(0),
    [selection, select] = useState("");
  const [linkMenu, setLinkMenu] = useState<LinkMenu | null>(null);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const prefs = useSettingsStore((s) => s.settings);
  useEffect(() => {
    if (!focused) setLinkMenu(null);
  }, [focused]);
  useEffect(() => {
    let live = true,
      detach = () => {};
    const pane = getPane(tab.entityId,tab.worktreeId);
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
          const exit = /^Exited \((-?\d+)\)$/.exec(pane.status);
          if (exit) exitRef.current?.(Number(exit[1]));
        };
        setStatus(pane.status);
        const unmount = pane.mount(host.current);
        if (focusedRef.current) pane.term.focus();
        pane.connect();
        const links = pane.term.registerLinkProvider({
          provideLinks(line, callback) {
            const text =
              pane.term.buffer.active
                .getLine(line - 1)
                ?.translateToString(true) || "";
            callback(
              [
                ...text.matchAll(/((?:\.{0,2}\/)?[\w./-]+\.[\w-]+):(\d+)\b/g),
              ].map((match) => ({
                text: match[0],
                range: {
                  start: { x: match.index + 1, y: line },
                  end: { x: match.index + match[0].length, y: line },
                },
                activate() {
                  const root =
                    useWorkspacesStore.getState().byId[tab.worktreeId]?.path;
                  let file = match[1];
                  if (root && file.startsWith(root + "/"))
                    file = file.slice(root.length + 1);
                  apply(tab.worktreeId, {
                    type: "open",
                    tab: {
                      ...makeTab(
                        tab.worktreeId,
                        tab.groupId,
                        "editor",
                        file,
                        file.split("/").pop() || file,
                      ),
                      location: { line: Number(match[2]) },
                    },
                  });
                },
              })),
            );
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
        if (live) setStatus(String(e));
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
            pane().term.paste("'" + path.replaceAll("'", "'\\''") + "'");
          })
          .catch((e) => setStatus(String(e)));
      }}
      style={{ opacity: focused ? 1 : prefs.terminalInactiveOpacity }}
      onMouseEnter={() => {
        if (prefs.terminalFocusMouse) pane().term.focus();
      }}
      onContextMenu={(e) => {
        if (prefs.terminalRightPaste) {
          e.preventDefault();
          void navigator.clipboard
            .readText()
            .then((s) => pane().term.paste(s))
            .catch((e) => setStatus(String(e)));
        }
      }}
      onKeyDown={(e) => {
        if (prefs.terminalShortcutPolicy === "terminal-first")
          e.stopPropagation();
      }}
      onKeyDownCapture={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "f") {
          e.preventDefault();
          e.stopPropagation();
          showSearch(true);
          field.current?.select();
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
      {!attached && <TerminalAccountSwitch id={tab.entityId} workspaceId={tab.worktreeId} />}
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
      {status && (
        <div role="status" className="terminal-status">
          {status}{" "}
          {!attached && status.startsWith("Exited") && (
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
