import type { Provider } from "../../entities/provider/model/types";
import { openNewWorkspace } from "../../shared/commands/new-workspace";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { QuickCommandMenu } from "../terminal-pane/QuickCommands";
import { lazy, Suspense } from "react";
import { dirtyTabPaths, useDirty, parkWorkspaceEditors } from "../editor/buffers";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import { SelectionQuote } from "../../widgets/native-chat/composer/SelectionQuote";
import { GitGraph } from "../right-sidebar/GitGraph";
import { Activity, useEffect, useState, type ReactNode } from "react";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  pointerWithin,
} from "@dnd-kit/core";
import { toggleNavigationPalette } from "../../shared/commands/navigation-palette";
import { SplitPaneLanding } from "./SplitPaneLanding";
import type { Action, Tab } from "../../entities/workspace-layout/model/layout";
import {
  apply,
  loadLayout,
  makeTab,
  reopen,
  tabPreferences,
  currentLayout,
  useLayout,
} from "../../entities/workspace-layout/model/tabs-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import type {
  Thread,
  ThreadSnapshot,
} from "../../entities/session/model/types";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { api } from "../../shared/api/client";
import { useRouterStore } from "../../shared/router/hash-router";
import { DropdownMenuSeparator } from "../../shared/ui/dropdown-menu";
import { TabBar, tabIcons } from "../tab-bar/TabBar";
import { DropZone, SplitTree } from "./SplitTree";
import "./tabs.css";
import { parseFileDiffEntity } from "../diff/file-diff-entity";
import { NewTabMenu } from "../tab-bar/NewTabMenu";
import { openBrowserTab } from "../browser-pane/navigation";
const TerminalPane = lazy(() => import("../terminal-pane/TerminalPane"));

const BrowserPane = lazy(() => import("../browser-pane/BrowserPane"));
const Editor = lazy(() => import("../editor/Editor"));
const CombinedDiff = lazy(() => import("../diff/CombinedDiff"));
const FileDiff = lazy(() => import("../diff/FileDiff"));
export type ChatPaneActions = { splitRight?: () => void; forkTerminal: () => Promise<void> };
type Props = {
  workspaceId: string;
  path: string;
  agents: Provider[];
  isTerminalRunning?: (ptyId: string) => boolean;
  renderChat: (id: string, focused: boolean, actions: ChatPaneActions) => ReactNode;
};
export function WorkspaceTabs({
  workspaceId: ws,
  path,
  agents,
  renderChat,
  isTerminalRunning,
}: Props) {
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void Promise.all([
        import("../editor/Editor"),
        import("../diff/FileDiff"),
        import("../diff/CombinedDiff"),
      ]).catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const layout = useLayout(ws);
  useEffect(() => () => parkWorkspaceEditors(ws), [ws]);
  const workspace = useWorkspacesStore((s) => s.byId[ws]);
  useEffect(() => {
    const onTitle = (ev: Event) => {
      const { id, title } = (ev as CustomEvent).detail;
      const t = currentLayout(ws)?.tabs.find(
        (t) => t.entityId === id && t.contentType === "terminal",
      );
      if (t && t.generatedLabel !== title)
        apply(ws, {
          type: "patch",
          id: t.id,
          patch: { generatedLabel: title },
        });
    };
    window.addEventListener("pty.title", onTitle);
    return () => window.removeEventListener("pty.title", onTitle);
  }, [ws]);
  const primaryOnly = useWorkspacesStore(
    (s) =>
      workspace?.kind === "primary" &&
      !s.idsByProject[workspace.projectId]?.some(
        (id) => !s.byId[id].isMain && !s.byId[id].isArchived,
      ),
  );
  const loaded = !!layout;
  useEffect(() => {
    if (
      !loaded ||
      !workspace?.setupLog ||
      workspace.setupState === "creating" ||
      workspace.setupState === "needs-trust"
    )
      return;
    let live = true;
    async function attach() {
      const sessions = await api<
        { id: string; title?: string; color?: string }[]
      >("pty/list", { workspaceId: ws });
      if (!live) return;
      for (const session of sessions) {
        if (
          !session.id.startsWith("default-") &&
          !session.id.startsWith("setup-")
        )
          continue;
        const l = currentLayout(ws);
        if (!l || l.tabs.some((t) => t.entityId === session.id)) continue;
        apply(ws, {
          type: "open",
          background: true,
          tab: {
            ...makeTab(
              ws,
              l.activeGroupId,
              "terminal",
              session.id,
              session.title || "Terminal",
            ),
            customLabel: session.title || null,
            color: session.color || null,
          },
        });
      }
    }
    const run = () =>
      void attach().catch((e) => {
        if (live) useWorkspaceStore.getState().setToast(String(e));
      });
    run();
    const timer =
      workspace.setupState === "setup" ? setInterval(run, 500) : undefined;
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [ws, workspace?.setupLog, workspace?.setupState, loaded]);
  const route = useRouterStore((s) => s.route);
  const routedChatId = route.screen === "workspaces" && route.tabId?.startsWith("chat:") ? route.tabId.slice(5) : "";
  const routedChat = useThreadsStore(s => routedChatId ? s.threadsById[routedChatId] : undefined);
  const [menu, setMenu] = useState(""),
    [drag, setDrag] = useState(false),
    [error, setError] = useState(""),
    [attempt, retry] = useState(0);
  const [picker, setPicker] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const toast = useWorkspaceStore.getState().setToast;
  function sync() {
    const l = currentLayout(ws)!,
      id =
        l.groups.find((g) => g.id === l.activeGroupId)?.activeTabId ??
        undefined;
    const r = useRouterStore.getState().route;
    if (r.screen !== "workspaces" || (r.workspaceId && r.workspaceId !== ws))
      return;
    localStorage.setItem("hunklo.focusedWorkspaceId", ws);
    localStorage.setItem("hunklo.focusedTabId", id ?? "");
    if (r.workspaceId !== ws || r.tabId !== id)
      useRouterStore
        .getState()
        .navigate(
          { screen: "workspaces", workspaceId: ws, tabId: id },
          { replace: true },
        );
  }
  function dispatch(action: Action) {
    apply(ws, action);
    sync();
  }
  useEffect(() => {
    let live = true;
    setError("");
    loadLayout(ws)
      .then(() => {
        if (
          !live ||
          route !== useRouterStore.getState().route ||
          route.screen !== "workspaces" ||
          route.threadId
        )
          return;
        const l = currentLayout(ws)!,
          id = route.tabId;
        if (routedChatId && (!routedChat || (routedChat.workspaceId && routedChat.workspaceId !== ws))) return;
        const t = l.tabs.find((t) => t.id === id);
        if (t) {
          if (
            l.activeGroupId !== t.groupId ||
            l.groups.find((g) => g.id === t.groupId)?.activeTabId !== id
          )
            apply(ws, { type: "focus", group: t.groupId, id });
        } else if (id?.startsWith("chat:")) {
          const entity = id.slice(5);
          apply(ws, {
            type: "open",
            tab: makeTab(
              ws,
              l.activeGroupId,
              "agent-session",
              entity,
              useThreadsStore.getState().threadsById[entity]?.title ?? "Chat",
            ),
          });
        }
        sync();
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [ws, route, attempt, routedChatId, routedChat?.id, routedChat?.workspaceId]);
  function open(
    group: string,
    kind: Tab["contentType"],
    entity: string,
    label: string,
    preview = false,
  ) {
    const l = currentLayout(ws)!,
      existing = l.tabs.find(
        (t) =>
          t.groupId === group &&
          t.contentType === kind &&
          t.entityId === entity,
      );
    if (existing) {
      dispatch({ type: "focus", group, id: existing.id });
      return;
    }
    dispatch({
      type: "open",
      tab: {
        ...makeTab(ws, group, kind, entity, label),
        isPreview: preview && tabPreferences().reusePreview,
      },
    });
  }
  async function chat(
    group: string,
    provider = useSettingsStore.getState().settings.provider,
  ) {
    try {
      const t = await api<Thread>("chat/create", {
        workspaceId: ws,
        title: "New chat",
        provider,
      });
      apply(ws, {
        type: "open",
        tab: {
          ...makeTab(ws, group, "agent-session", t.id, t.title),
          agentSessionAgent: provider,
        },
      });
      sync();
    } catch (e) {
      toast(String(e));
    }
  }
  async function close(ids: string[]) {
    if (!layout) return;
    const dirty = useDirty.getState();
    const closingPaths = layout.tabs.filter(t => ids.includes(t.id)).flatMap(t => dirtyTabPaths(t, dirty));
    const remainingPaths = new Set(layout.tabs.filter(t => !ids.includes(t.id)).flatMap(t => dirtyTabPaths(t, dirty)));
    if (
      closingPaths.some(path => !remainingPaths.has(path)) &&
      !(await confirmAction({ title: "Discard unsaved changes?", description: "Your edits to the open files will be lost.", confirmLabel: "Discard", destructive: true }))
    )
      return;
    if (
      layout.tabs.some((t) => ids.includes(t.id) && t.isPinned) &&
      !(await confirmAction({ title: "Close pinned tabs?", confirmLabel: "Close" }))
    )
      return;
    const closingTerminals = layout.tabs.filter(
      (t) => ids.includes(t.id) && t.contentType === "terminal",
    );
    if (tabPreferences().confirmTerminal && closingTerminals.length) {
      try {
        const states = await api<{ id: string; exited: boolean }[]>(
          "pty/list",
          { workspaceId: ws },
        );
        if (
          closingTerminals.some(
            (t) =>
              isTerminalRunning?.(t.entityId) ??
              states.some((s) => s.id === t.entityId && !s.exited),
          ) &&
          !(await confirmAction({ title: "Close running terminals?", description: "Running processes will be stopped.", confirmLabel: "Close", destructive: true }))
        )
          return;
      } catch (e) {
        toast(String(e));
        return;
      }
    }
    for (const tab of closingTerminals) {
      try {
        await api("pty/close", { id: tab.entityId });
        (await import("../terminal-pane/pane")).disposePane(tab.entityId);
      } catch (e) {
        if (!String(e).includes("Unknown terminal")) {
          toast(String(e));
          return;
        }
      }
    }
    dispatch({ type: "close", ids });
  }
  async function duplicateChat(group: string, tab: Tab) {
    try {
      const original = await api<ThreadSnapshot>("thread/get", {
        id: tab.entityId,
      });
      const turn = original.turns.filter((t) => t.status !== "reverted").at(-1);
      if (!turn) {
        await chat(group, original.thread.provider);
        return;
      }
      const copy = await api<ThreadSnapshot>("thread/fork", {
        id: tab.entityId,
        turnId: turn.id,
        latestTurnId: original.turns.at(-1)?.id,
      });
      useThreadsStore.getState().hydrateSnapshot(copy);
      open(group, "agent-session", copy.thread.id, copy.thread.title);
    } catch (e) {
      toast(String(e));
    }
  }
  function action(group: string, op: string, t?: Tab, value?: string) {
    if (!layout) return;
    const g = layout.groups.find((g) => g.id === group)!;
    switch (op) {
      case "new-split":
        dispatch({
          type: "split",
          direction: "horizontal",
          group,
          newGroup: crypto.randomUUID(),
        });
        break;
      case "collapse":
        dispatch({ type: "collapse", group });
        break;
      case "close-pane":
        if (g.tabOrder.length) close(g.tabOrder);
        else dispatch({ type: "collapse", group });
        break;
      case "select":
        if (t) dispatch({ type: "focus", group, id: t.id, time: Date.now() });
        break;
      case "close":
        if (t) close([t.id]);
        break;
      case "close-others":
        close(
          layout.tabs
            .filter((x) => x.groupId === group && x.id !== t?.id && !x.isPinned)
            .map((x) => x.id),
        );
        break;
      case "horizontal":
      case "vertical":
        if (t?.contentType === "terminal") {
          const newGroup = crypto.randomUUID();
          dispatch({ type: "split", direction: op, group, newGroup });
          open(newGroup, "terminal", crypto.randomUUID(), "Terminal");
          break;
        }
        dispatch({
          type: "split",
          direction: op,
          group,
          newGroup: crypto.randomUUID(),
          id: t?.id,
        });
        break;
      case "duplicate":
        if (t) {
          if (t.contentType === "agent-session") void duplicateChat(group, t);
          else
            dispatch({
              type: "open",
              tab: {
                ...t,
                id: crypto.randomUUID(),
                entityId: ["browser", "terminal"].includes(t.contentType)
                  ? crypto.randomUUID()
                  : t.entityId,
                isPreview: false,
              },
            });
        }
        break;
      case "move":
        if (t && value) dispatch({ type: "move", id: t.id, group: value });
        break;
      case "archive":
      case "delete":
        if (t)
          void (async () => {
            if (
              op === "delete" &&
              !(await confirmAction({ title: "Permanently delete this chat and its history?", confirmLabel: "Delete", destructive: true }))
            )
              return;
            await api("thread/" + op, { id: t.entityId });
            dispatch({ type: "close", ids: [t.id], forget: true });
          })().catch((e) => toast(String(e)));
        break;
      case "color":
        if (t)
          dispatch({
            type: "patch",
            id: t.id,
            patch: { color: value || null },
          });
        break;
      case "handoff":
        if (t && value)
          void api<import("../../entities/session/model/types").ThreadSnapshot>(
            "thread/handoff",
            { id: t.entityId, provider: value },
          )
            .then((snap) => {
              useThreadsStore.getState().hydrateSnapshot(snap);
              dispatch({
                type: "open",
                tab: makeTab(
                  ws,
                  group,
                  "agent-session",
                  snap.thread.id,
                  snap.thread.title,
                ),
              });
            })
            .catch((e) => toast(String(e)));
        break;
      case "rename":
        if (t) {
          const label = value ?? null;
          if (label?.trim() && t.contentType === "agent-session")
            void api("thread/rename", {
              id: t.entityId,
              title: label.trim(),
            }).catch((e) => toast(String(e)));
          if (label !== null)
            dispatch({
              type: "patch",
              id: t.id,
              patch: { customLabel: label.trim() || null },
            });
        }
        break;
      case "pin":
        if (t)
          dispatch({
            type: "patch",
            id: t.id,
            patch: { isPinned: !t.isPinned },
          });
        break;
      case "promote":
        if (t?.isPreview)
          dispatch({ type: "patch", id: t.id, patch: { isPreview: false } });
        break;
      case "relative":
      case "path":
        if (t)
          void navigator.clipboard
            .writeText(op === "relative" ? t.entityId : path + "/" + t.entityId)
            .catch((e) => toast(String(e)));
        break;
      case "markdown":
        if (t)
          dispatch({
            type: "open",
            tab: {
              ...makeTab(
                ws,
                group,
                "editor",
                t.entityId,
                "Preview · " + t.label,
              ),
              id: "markdown:" + group + ":" + t.entityId,
              location: { markdownPreview: true },
            },
          });
        break;
    }
  }
  useEffect(() => {
    function command(event: Event) {
      if (!layout) return;
      const op = (event as CustomEvent<string>).detail,
        g = layout.groups.find((g) => g.id === layout.activeGroupId)!,
        t = layout.tabs.find((t) => t.id === g.activeTabId);
      if (op === "new-chat") void chat(g.id);
      else if (op === "terminal" || op === "browser")
        open(
          g.id,
          op,
          crypto.randomUUID(),
          op === "terminal" ? "Terminal" : "Browser",
        );
      else if (op === "markdown") newMarkdown(g.id);
      else if (op === "changes") open(g.id, "diff", "diff:working", "Working changes");
      else if (op === "browser-right") {
        const next = crypto.randomUUID();
        if (layout.groups.length < 6) {
          dispatch({
            type: "split",
            direction: "horizontal",
            group: g.id,
            newGroup: next,
          });
          open(next, "browser", crypto.randomUUID(), "Browser");
        }
      } else if (op === "split-down") action(g.id, "vertical", t);
      else if (op === "create") setMenu(g.id);
      else if (op === "close") action(g.id, "close", t);
      else if (op === "reopen") {
        reopen(ws);
        sync();
      } else if (op === "split") action(g.id, "horizontal", t);
      else if (op === "close-editors")
        close(
          layout.tabs
            .filter((t) => t.contentType === "editor")
            .map((t) => t.id),
        );
      else if (op.startsWith("focus-")) {
        const direction = op.slice(6),
          panels = Array.from(
            document.querySelectorAll<HTMLElement>("[data-tab-pane]"),
          );
        const source = panels
          .find((p) => p.dataset.tabPane === g.id)
          ?.getBoundingClientRect();
        if (!source) return;
        const horizontal = ["Left", "Right"].includes(direction),
          reverse = ["Left", "Up"].includes(direction);
        const candidates = panels
          .map((el) => {
            const r = el.getBoundingClientRect();
            return {
              el,
              dist: horizontal
                ? reverse
                  ? source.left - r.right
                  : r.left - source.right
                : reverse
                  ? source.top - r.bottom
                  : r.top - source.bottom,
              overlap: horizontal
                ? Math.min(r.bottom, source.bottom) -
                  Math.max(r.top, source.top)
                : Math.min(r.right, source.right) -
                  Math.max(r.left, source.left),
            };
          })
          .filter((p) => p.dist >= 0 && p.overlap > 0)
          .sort((a, b) => a.dist - b.dist || b.overlap - a.overlap);
        if (candidates[0]) {
          const group = candidates[0].el.dataset.tabPane!;
          dispatch({ type: "focus", group });
          candidates[0].el.focus();
        }
      } else {
        const order = op.endsWith("-type")
          ? g.tabOrder.filter(
              (id) =>
                layout.tabs.find((x) => x.id === id)?.contentType ===
                t?.contentType,
            )
          : g.tabOrder;
        const next =
          order[
            (order.indexOf(g.activeTabId ?? "") +
              (op.startsWith("previous") ? -1 : 1) +
              order.length) %
              order.length
          ];
        const id =
          op === "recent" && tabPreferences().order === "mru"
            ? (g.recentTabIds?.at(-2) ?? next)
            : next;
        if (id) dispatch({ type: "focus", group: g.id, id });
      }
    }
    function slash(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        layout &&
        !layout.groups.find((g) => g.id === layout.activeGroupId)
          ?.activeTabId &&
        !(e.target as HTMLElement)?.closest(
          "input,textarea,[contenteditable=true]",
        )
      ) {
        e.preventDefault();
        document
          .querySelector<HTMLInputElement>(
            '[data-tab-pane="' +
              CSS.escape(layout.activeGroupId) +
              '"] .workspace-landing input',
          )
          ?.focus();
      }
    }
    window.addEventListener("workspace-tab-command", command);
    window.addEventListener("keydown", slash);
    return () => {
      window.removeEventListener("workspace-tab-command", command);
      window.removeEventListener("keydown", slash);
    };
  });
  if (!layout)
    return (
      <div aria-busy={!error} aria-label="Workspace">
        {error && <button onClick={() => retry(attempt + 1)}>{error} · Retry</button>}
      </div>
    );
  function openFile(group: string, file: string) {
    open(group, "editor", file, file.split("/").at(-1)!, true);
    setPicker("");
  }
  function newMarkdown(group: string) {
    const name = "Untitled-" + crypto.randomUUID().slice(0, 8) + ".md";
    void api("fs/create", { workspaceId: ws, path: name })
      .then(() => open(group, "editor", name, name))
      .catch((e) => toast(String(e)));
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) =>
        pointerWithin(args).sort(
          (a, b) =>
            Number(String(b.id).startsWith("before:")) -
            Number(String(a.id).startsWith("before:")),
        )
      }
      onDragStart={() => setDrag(true)}
      onDragCancel={() => setDrag(false)}
      onDragEnd={({ active, over }) => {
        setDrag(false);
        const data = over?.data.current;
        if (!data) return;
        const id = String(active.id),
          group = String(data.group);
        if (["horizontal", "vertical"].includes(data.zone))
          dispatch({
            type: "split",
            direction: data.zone,
            group,
            newGroup: crypto.randomUUID(),
            id,
          });
        else dispatch({ type: "move", id, group, before: data.before });
      }}
    >
      <div data-workspace-layout={ws} className="workspace-layout">
        <SelectionQuote workspaceId={ws} />
        <SplitTree
          node={layout.root}
          resize={(path, ratio) => dispatch({ type: "resize", path, ratio })}
          render={(group, topLeft, topRight) => {
            const g = layout.groups.find((g) => g.id === group)!,
              tabs = g.tabOrder.map((id) =>
                layout.tabs.find((t) => t.id === id)!,
              ),
              t = tabs.find((t) => t.id === g.activeTabId),
              focused = group === layout.activeGroupId;
            const terminal = () =>
              open(group, "terminal", crypto.randomUUID(), "Terminal");
            const createMenu = (
              <NewTabMenu
                agents={agents}
                repo={path}
                newChat={(agent) => void chat(group, agent)}
                newTerminal={terminal}
                newBrowser={(url) =>
                  url
                    ? void openBrowserTab(ws, url)
                    : open(group, "browser", crypto.randomUUID(), "Browser")
                }
                newMarkdown={() => newMarkdown(group)}
                openMarkdown={() => setPicker(group)}
                openFile={(file) => open(group, "editor", file, file.split("/").pop() || file)}
                extra={
                  <>
                    <DropdownMenuSeparator />
                    <QuickCommandMenu workspaceId={ws} tab={t} />
                  </>
                }
              />
            );
            return (
              <section
                key={group}
                tabIndex={-1}
                data-tab-pane={group}
                className="workspace-pane"
                onPointerDownCapture={() => {
                  if (!focused) dispatch({ type: "focus", group });
                }}
              >
                <TabBar
                  topLeft={topLeft}
                  topRight={topRight}
                  agents={agents}
                  groups={layout.groups}
                  group={g}
                  tabs={tabs}
                  focused={focused}
                  showCreate={menu === group}
                  onCreate={(o) => setMenu(o ? group : "")}
                  createMenu={createMenu}
                  canSplit={layout.groups.length < 6}
                  canClosePane={layout.groups.length > 1}
                  action={(op, t, v) => action(group, op, t, v)}
                />
                <div
                  className="workspace-pane-body"
                  onFocusCapture={() => {
                    if (!focused) dispatch({ type: "focus", group });
                  }}
                >
                  {tabs.map((tab) => {
                    const selected = tab.id === g.activeTabId;
                    if (
                      !selected &&
                      (tab.contentType === "terminal" ||
                        tab.contentType === "browser")
                    )
                      return null;
                    const Icon = tabIcons[tab.contentType];
                    return (
                      <Activity
                        key={tab.id}
                        mode={selected ? "visible" : "hidden"}
                      >
                        {tab.contentType === "browser" ? (
                          <Suspense fallback={null}>
                            <BrowserPane tab={tab} />
                          </Suspense>
                        ) : tab.contentType === "terminal" ? (
                          <Suspense fallback={null}>
                            <TerminalPane tab={tab} focused={focused} />
                          </Suspense>
                        ) : tab.contentType === "agent-session" ? (
                          renderChat(tab.entityId, focused && selected, {
                            splitRight: layout.groups.length < 6 ? () => action(group, "new-split") : undefined,
                            forkTerminal: async () => {
                              const id = crypto.randomUUID();
                              await api("pty/open", { workspaceId: ws, id, forkChatId: tab.entityId });
                              open(group, "terminal", id, "Terminal");
                            },
                          })
                        ) : tab.contentType === "editor" ? (
                          <Suspense fallback={null}>
                            <Editor tab={tab} />
                          </Suspense>
                        ) : tab.contentType === "diff" && parseFileDiffEntity(tab.entityId) ? (
                          <Suspense fallback={null}>
                            <FileDiff tab={tab} repo={path} />
                          </Suspense>
                        ) : tab.contentType === "diff" ? (
                          <Suspense fallback={null}>
                            <CombinedDiff
                              tab={tab}
                              repo={path}
                              agents={agents}
                            />
                          </Suspense>
                        ) : tab.contentType === "git-graph" ? (
                          <GitGraph workspaceId={ws} />
                        ) : (
                          <div className="workspace-placeholder">
                            <Icon size={28} />
                            <span>{tab.customLabel ?? tab.label}</span>
                          </div>
                        )}
                      </Activity>
                    );
                  })}
                  {!t && (
                    <SplitPaneLanding
                      path={path}
                      agents={agents}
                      newChat={(agent) => void chat(group, agent)}
                      openFile={(file) => openFile(group, file)}
                      newWorkspace={
                        primaryOnly && workspace
                          ? () => openNewWorkspace(workspace.projectId)
                          : undefined
                      }
                      closePane={
                        layout.groups.length > 1
                          ? () => action(group, "close-pane")
                          : undefined
                      }
                      run={(op) => {
                        if (op === "create") setMenu(group);
                        if (op === "terminal") terminal();
                        if (op === "browser")
                          open(
                            group,
                            "browser",
                            crypto.randomUUID(),
                            "Browser",
                          );
                        if (op === "markdown") newMarkdown(group);
                        if (op === "quick-open")
                          toggleNavigationPalette("quick");
                        if (op === "reopen") {
                          reopen(ws);
                          sync();
                        }
                      }}
                    />
                  )}
                  {drag && (
                    <div className="workspace-drop-layer">
                      <DropZone group={group} zone="center" />
                      {layout.groups.length < 6 && (
                        <>
                          <DropZone group={group} zone="horizontal" />
                          <DropZone group={group} zone="vertical" />
                        </>
                      )}
                    </div>
                  )}
                </div>
              </section>
            );
          }}
        />
        {picker && (
          <SplitPaneLanding
            path={path}
            filesOnly
            openFile={(file) => openFile(picker, file)}
            dismiss={() => setPicker("")}
          />
        )}
      </div>
    </DndContext>
  );
}
