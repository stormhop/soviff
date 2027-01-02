import { ChatLayer, type RenderChatLayer } from "./ChatLayer";
import { PaneErrorBoundary } from "../../shared/ui/pane-error-boundary";
import { UnavailableFolder } from "./UnavailableFolder";
import { createChat } from "../../entities/session/model/create-chat";
import { SkeletonCode } from "../../shared/ui/skeleton";
import { workspaceSettings } from "../../entities/space/model/spaces";
import { msg } from "../../shared/i18n/use-translate";
import { chatNameError } from "../../entities/session/model/chat-name";
import type { Provider } from "../../entities/provider/model/types";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { QuickCommandMenu } from "../terminal-pane/QuickCommands";
import { closeTerminal } from "../terminal-pane/sessions";
import { memo, startTransition, Suspense } from "react";
import { preloadable } from "../../shared/lib/preloadable";
import { Editor, CombinedDiff, FileDiff } from "./file-views";
import { dirtyTabPaths, useDirty, parkWorkspaceEditors } from "../editor/buffers";
import { confirmAction } from "../../shared/ui/confirm-dialog";
import { SelectionQuote } from "../../widgets/native-chat/composer/SelectionQuote";
import { GitGraph } from "../right-sidebar/GitGraph";
import { isTaskFolder, memberUsable } from "../../entities/work-task/model/work-tasks";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { TaskOverview } from "../work-task/TaskOverview";
import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { toggleNavigationPalette } from "../../shared/commands/navigation-palette";
import { syncWorkspaceTab, confirmClosingPinnedTabs, watchLastTab } from "./tab-navigation";
import { SplitPaneLanding } from "./SplitPaneLanding";
import { openDefaultChat } from "./default-chat";
import { transition, type Action, type Tab } from "../../entities/workspace-layout/model/layout";
import {
  apply,
  loadLayout,
  makeChatTab,
  makeTab,
  reopen,
  tabPreferences,
  currentLayout,
  useLayout,
} from "../../entities/workspace-layout/model/tabs-store";
import { maxIdleChats, readChat, useThreadsStore } from "../../entities/session/model/threads-store";
import type {
  ThreadSnapshot,
} from "../../entities/session/model/types";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { api } from "../../shared/api/client";
import { copyText } from "../../shared/lib/clipboard";
import { useRouterStore } from "../../shared/router/hash-router";
import { TabBar, tabIcons } from "../tab-bar/TabBar";
import { TabBarActions } from "../app-shell/ui/ShellChrome";
import { WorkspaceLead } from "../app-shell/ui/WorkspaceHeader";
import { PaneDropOverlay, SplitTree } from "./SplitTree";
import { TabPointerSensor } from "./TabPointerSensor";
import { resolveTabDropTarget, tabDropId } from "./tab-drop-target";
import "./tabs.css";
import { queryClient } from "../../shared/api/query-client";
import { fileSectionQuery } from "../diff/file-section-query";
import { parseFileDiffEntity } from "../diff/file-diff-entity";
import { NewTabMenu, type NewChatOptions } from "../tab-bar/NewTabMenu";
const TerminalPane = preloadable(() => import("../terminal-pane/TerminalPane"));

const TabActivity = memo(function TabActivity({ selected, children }: { selected: boolean; children: ReactNode }) {
  const [visited, setVisited] = useState(selected);
  if (!visited && !selected) return null;
  if (!visited) setVisited(true);
  return <Activity mode={selected ? "visible" : "hidden"}><PaneErrorBoundary>{children}</PaneErrorBoundary></Activity>;
}, (prev, next) => !prev.selected && !next.selected);

export type ChatPaneActions = {
  linkedWorkspaceId?: string;
  forkTerminal: () => Promise<void>;
};
type Props = {
  nested?: boolean;
  workspaceId: string;
  path: string;
  agents: Provider[];
  isTerminalRunning?: (ptyId: string) => boolean;
  renderChat: (id: string, focused: boolean, actions: ChatPaneActions, visible: boolean) => ReactNode;
};
const ChatTab = memo(function ChatTab({ group, linkedWorkspaceId, renderChat, forkTerminal, ...layer }: {
  group: string;
  threadId: string;
  linkedWorkspaceId?: string;
  selected: boolean;
  focused: boolean;
  warm: boolean;
  renderChat: Props["renderChat"];
  forkTerminal: (group: string, threadId: string) => Promise<void>;
}) {
  const { threadId } = layer;
  const render = useCallback<RenderChatLayer>(
    (id, visible, focused) => renderChat(id, focused, {
      linkedWorkspaceId,
      forkTerminal: () => forkTerminal(group, threadId),
    }, visible),
    [renderChat, linkedWorkspaceId, forkTerminal, group, threadId],
  );
  return <ChatLayer {...layer} render={render} />;
});

export function WorkspaceTabs({
  nested = false,
  workspaceId: ws,
  path,
  agents,
  renderChat,
  isTerminalRunning,
}: Props) {
  const creatingDefaultChat = useWorkspaceStore((s) => s.creatingDefaultChat.includes(ws));
  const responding = useThreadsStore(s => {
    const status = s.threadsById[s.activeThreadId]?.status;
    return status === "running" || status === "starting";
  });
  const layout = useLayout(ws);
  const hasFileDiff = layout?.tabs.some(tab => tab.contentType === "diff" && parseFileDiffEntity(tab.entityId));
  useEffect(() => {
    if (responding) return;
    let timer: number | undefined;
    function stop() {
      window.clearTimeout(timer);
      window.removeEventListener("input", schedule, true);
      window.removeEventListener("keydown", schedule, true);
      window.removeEventListener("focus", schedule);
    }
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (document.visibilityState !== "visible" || !document.hasFocus()) return;
        stop();
        void TerminalPane.preload().catch(() => undefined);
        void Editor.preload().catch(() => undefined);
        if (hasFileDiff) void FileDiff.preload().catch(() => undefined);
      }, 1500);
    }
    window.addEventListener("input", schedule, true);
    window.addEventListener("keydown", schedule, true);
    window.addEventListener("focus", schedule);
    schedule();
    return stop;
  }, [responding, hasFileDiff]);
  useEffect(() => watchLastTab(ws), [ws]);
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
  const loaded = !!layout;
  const overview = useProjectsStore((s) => isTaskFolder(workspace, s.byId));
  const missingOverview = overview && !!layout && !layout.tabs.some((tab) => tab.contentType === "task-overview");
  useEffect(() => {
    if (!missingOverview) return;
    const current = currentLayout(ws);
    if (!current) return;
    apply(ws, {
      type: "open",
      background: current.tabs.length > 0,
      tab: { ...makeTab(ws, current.activeGroupId, "task-overview", ws, "Overview"), id: "task-overview", isPinned: true },
    });
  }, [ws, missingOverview]);
  const [chatFailed, setChatFailed] = useState(false);
  const startsChat = nested && !overview && layout?.tabs.length === 0 && !!workspace && memberUsable(workspace) && !chatFailed;
  useEffect(() => {
    if (!startsChat) return;
    const { route } = useRouterStore.getState();
    if (route.screen !== "workspaces" || (route.workspaceId && route.workspaceId !== ws)) return;
    openDefaultChat(ws, { reuse: true }).catch((e) => {
      setChatFailed(true);
      useWorkspaceStore.getState().setToast(String(e));
    });
  }, [ws, startsChat]);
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
  const tabsById = useMemo(() => new Map(layout?.tabs.map(tab => [tab.id, tab])), [layout?.tabs]);
  const restoring = useRef(true);
  useEffect(() => {
    if (layout) restoring.current = false;
  }, [layout]);
  const routedTab = restoring.current && route.screen === "workspaces" && route.workspaceId === ws && route.tabId
    ? tabsById.get(route.tabId) : undefined;
  const routedChatId = route.screen === "workspaces" && route.tabId?.startsWith("chat:") ? route.tabId.slice(5) : "";
  const routedWorkspace = useThreadsStore(s => {
    const thread = routedChatId && s.threadsById[routedChatId];
    return thread ? thread.workspaceId || "" : undefined;
  });
  const [warmTab, setWarmTab] = useState("");
  useLayoutEffect(() => () => setWarmTab(""), []);
  const [menu, setMenu] = useState(""),
    [draggedTab, setDraggedTab] = useState<ReactNode>(null),
    [error, setError] = useState(""),
    [attempt, retry] = useState(0);
  const [picker, setPicker] = useState("");
  useEffect(() => {
    if (menu) void TerminalPane.preload().catch(() => undefined);
  }, [menu]);
  const workspaceLayout = useRef<HTMLDivElement>(null);
  const dragPointer = useRef<{ id: number; releasedAt?: { x: number; y: number } } | null>(null);
  const sensors = useSensors(
    useSensor(TabPointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const toast = useWorkspaceStore.getState().setToast;
  function sync() {
    syncWorkspaceTab(ws);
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
          (route.workspaceId && route.workspaceId !== ws) ||
          route.threadId
        )
          return;
        const l = currentLayout(ws)!,
          id = route.tabId;
        const t = l.tabs.find((t) => t.id === id);
        if (routedChatId && routedWorkspace === undefined) return;
        if (
          routedWorkspace && routedWorkspace !== ws &&
          t?.location?.linkedWorkspaceId !== routedWorkspace
        ) return;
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
  }, [ws, route, attempt, routedChatId, routedWorkspace]);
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
  const openTab = useRef(open);
  useLayoutEffect(() => {
    openTab.current = open;
  });
  const forkTerminal = useCallback(async (group: string, threadId: string) => {
    const id = crypto.randomUUID();
    await api("pty/open", { workspaceId: ws, id, forkChatId: threadId });
    openTab.current(group, "terminal", id, "Terminal");
  }, [ws]);
  async function chat(
    group: string,
    provider = workspaceSettings(ws).provider,
    options?: NewChatOptions,
  ) {
    try {
      const settings =
        options?.effort || options?.serviceTier
          ? {
              ...(options.effort ? { reasoningEffort: options.effort } : {}),
              ...(options.serviceTier ? { serviceTier: options.serviceTier } : {}),
            }
          : undefined;
      const t = await createChat({
        workspaceId: ws,
        title: "New chat",
        provider,
        ...(options?.model ? { model: options.model } : {}),
        ...(settings ? { settings } : {}),
      });
      apply(ws, {
        type: "open",
        tab: {
          ...makeTab(ws, group, "agent-session", t.id, t.title),
          agentSessionAgent: provider,
        },
      });
      sync();
      if (options?.prompt) {
        const snapshot = await api<ThreadSnapshot>("thread/send", {
          id: t.id,
          repo: t.repo,
          prompt: options.prompt,
          ...(options.model ? { model: options.model } : {}),
          ...(settings ? { settings } : {}),
        });
        useThreadsStore.getState().hydrateSnapshot(snapshot);
      }
    } catch (e) {
      toast(String(e));
    }
  }
  async function agentTerminal(
    group: string,
    agent: Provider,
    options?: NewChatOptions,
  ) {
    try {
      const settings =
        options?.effort || options?.serviceTier
          ? {
              ...(options.effort ? { reasoningEffort: options.effort } : {}),
              ...(options.serviceTier ? { serviceTier: options.serviceTier } : {}),
            }
          : undefined;
      const t = await createChat({
        workspaceId: ws,
        title: agent.name,
        provider: agent.id,
        ...(options?.model ? { model: options.model } : {}),
        ...(settings ? { settings } : {}),
      });
      const id = crypto.randomUUID();
      await api("pty/open", { workspaceId: ws, id, forkChatId: t.id });
      open(group, "terminal", id, agent.name);
      if (options?.prompt) {
        await api("pty/input", { id, data: options.prompt + "\r" });
      }
    } catch (e) {
      toast(String(e));
    }
  }
  async function close(targets: string[]) {
    if (!layout) return;
    const ids = targets.filter((id) => tabsById.get(id)?.contentType !== "task-overview");
    if (!ids.length) return;
    const dirty = useDirty.getState();
    const closingPaths = layout.tabs.filter(t => ids.includes(t.id)).flatMap(t => dirtyTabPaths(t, dirty));
    const remainingPaths = new Set(layout.tabs.filter(t => !ids.includes(t.id)).flatMap(t => dirtyTabPaths(t, dirty)));
    if (
      closingPaths.some(path => !remainingPaths.has(path)) &&
      !(await confirmAction({ title: msg("Discard unsaved changes?"), description: msg("Your edits to the open files will be lost."), confirmLabel: msg("Discard"), destructive: true }))
    )
      return;
    if (!(await confirmClosingPinnedTabs(layout.tabs.filter((t) => ids.includes(t.id))))) return;
    const closingTerminals = layout.tabs.filter(
      (t) => ids.includes(t.id) && t.contentType === "terminal",
    );
    if (tabPreferences().confirmTerminal && closingTerminals.length) {
      try {
        const states = await api<
          { id: string; exited: boolean; hasForegroundChild?: boolean }[]
        >("pty/list", { workspaceId: ws });
        if (
          closingTerminals.some(
            (t) =>
              isTerminalRunning?.(t.entityId) ??
              states.some(
                (s) =>
                  s.id === t.entityId &&
                  !s.exited &&
                  s.hasForegroundChild !== false,
              ),
          ) &&
          !(await confirmAction({ title: msg("Close running terminals?"), description: msg("Running processes will be stopped."), confirmLabel: msg("Close"), destructive: true }))
        )
          return;
      } catch (e) {
        toast(String(e));
        return;
      }
    }
    const failed = new Map<string, string>();
    let failure: unknown;
    for (const tab of closingTerminals) {
      try {
        await closeTerminal(tab.entityId);
        (await import("../terminal-pane/pane")).disposePane(tab.entityId);
      } catch (e) {
        failure = e;
        failed.set(tab.id, tab.customLabel || tab.generatedLabel || tab.label);
      }
    }
    const finished = ids.filter((id) => !failed.has(id));
    if (finished.length) dispatch({ type: "close", ids: finished });
    if (failed.size)
      toast(msg("Could not close: {{names}}", { names: [...failed.values()].join(", ") }) + "\n" + String(failure));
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
      dispatch({ type: "open", tab: makeChatTab(ws, group, copy.thread) });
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
        if (g.tabOrder.some((id) => tabsById.get(id)?.contentType !== "task-overview")) close(g.tabOrder);
        else dispatch({ type: "collapse", group });
        break;
      case "prepare": {
        const next = !t || g.activeTabId !== t.id ? t : transition(layout, { type: "close", ids: [t.id] })
          .groups.find((item) => item.id === group)?.activeTabId;
        const chat = layout.tabs.find((item) => item.id === (typeof next === "string" ? next : next?.id));
        if (chat?.contentType !== "agent-session") break;
        const warm = () => startTransition(() => setWarmTab(chat.id));
        if (useThreadsStore.getState().historyBefore[chat.entityId] !== undefined) warm();
        else void readChat(chat.entityId).then((snapshot) => snapshot && warm()).catch(() => undefined);
        break;
      }
      case "select":
        if (t) {
          const diff = t.contentType === "diff" && parseFileDiffEntity(t.entityId);
          if (diff) {
            void FileDiff.preload().catch(() => undefined);
            void queryClient.prefetchQuery(fileSectionQuery(ws, diff.scope, diff.path));
          }
          if (t.isPreview) dispatch({ type: "patch", id: t.id, patch: { isPreview: false } });
          dispatch({ type: "focus", group, id: t.id, time: Date.now() });
        }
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
                entityId: t.contentType === "terminal"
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
              !(await confirmAction({ title: msg("Permanently delete this chat and its history?"), confirmLabel: msg("Delete"), destructive: true }))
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
                tab: makeChatTab(ws, group, snap.thread),
              });
            })
            .catch((e) => toast(String(e)));
        break;
      case "rename":
        if (t) {
          const label = value ?? null;
          if (t.contentType === "agent-session") {
            const trimmed = label?.trim() ?? "";
            const error = chatNameError(trimmed);
            if (error) {
              toast(error);
              break;
            }
            const existing =
              useThreadsStore.getState().threadsById[t.entityId]?.title?.trim() ??
              "";
            if (trimmed === existing && !t.customLabel) break;
            void api<import("../../entities/session/model/types").Thread>(
              "thread/rename",
              {
                id: t.entityId,
                title: trimmed,
              },
            )
              .then((updated) => {
                useThreadsStore.setState((s) => ({
                  threadsById: { ...s.threadsById, [updated.id]: updated },
                }));
                if (t.customLabel) {
                  dispatch({
                    type: "patch",
                    id: t.id,
                    patch: { customLabel: null },
                  });
                }
              })
              .catch((e) => toast(String(e)));
          } else if (label !== null) {
            dispatch({
              type: "patch",
              id: t.id,
              patch: { customLabel: label.trim() || null },
            });
          }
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
        if (t) {
          const isAbs = Boolean(t.location?.linkedFile) || /^([/\\]|[A-Za-z]:[/\\])/.test(t.entityId);
          const full = isAbs ? t.entityId : path.replace(/[/\\]+$/, "") + "/" + t.entityId.replace(/^[/\\]+/, "");
          void copyText(op === "relative" ? t.entityId : full).catch((e) => toast(String(e)));
        }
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
                msg("Preview · {{label}}", { label: t.label }),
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
      else if (op === "terminal")
        open(
          g.id,
          op,
          crypto.randomUUID(),
          "Terminal",
        );
      else if (op === "markdown") newMarkdown(g.id);
      else if (op === "changes") open(g.id, "diff", "diff:working", "Working changes");
      else if (op === "split-down") action(g.id, "vertical", t);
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
    window.addEventListener("workspace-tab-command", command);
    return () => {
      window.removeEventListener("workspace-tab-command", command);
    };
  });
  if (!layout)
    return (
      <div aria-busy={!error} aria-label={msg("Workspace")}>
        {error && <button onClick={() => retry(attempt + 1)}>{error}{msg(" · Retry")}</button>}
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
  function clearDrag() {
    dragPointer.current = null;
    setDraggedTab(null);
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={({ active, pointerCoordinates }) => {
        const source = active.data.current?.group;
        if (!pointerCoordinates || !source) return [];
        const target = resolveTabDropTarget(workspaceLayout.current, pointerCoordinates, layout, source);
        return target ? [{ id: tabDropId(target), data: { target } }] : [];
      }}
      onDragStart={({ active, activatorEvent }) => {
        const data = active.data.current;
        if (!data) return;
        setDraggedTab(data.contents);
        if (activatorEvent instanceof PointerEvent) {
          dragPointer.current = { id: activatorEvent.pointerId };
        }
      }}
      onDragCancel={clearDrag}
      onDragEnd={({ active }) => {
        const point = dragPointer.current?.releasedAt;
        clearDrag();
        const latestLayout = currentLayout(ws);
        const tab = latestLayout?.tabs.find((candidate) => candidate.id === active.id);
        if (!point || !latestLayout || !tab) return;
        const data = resolveTabDropTarget(workspaceLayout.current, point, latestLayout, tab.groupId);
        if (!data) return;
        const { id } = tab;
        const { group } = data;
        if (data.zone && data.zone !== "center")
          dispatch({
            type: "split",
            direction: data.zone === "left" || data.zone === "right" ? "horizontal" : "vertical",
            insertBefore: data.zone === "left" || data.zone === "up",
            group,
            newGroup: crypto.randomUUID(),
            id,
          });
        else if (data.zone !== "center" || tab.groupId !== group)
          dispatch({ type: "move", id, group, before: data.before });
      }}
    >
      <div
        ref={workspaceLayout}
        data-workspace-layout={ws}
        data-tab-dragging={draggedTab !== null}
        className="workspace-layout"
        onPointerUpCapture={(event) => {
          const pointer = dragPointer.current;
          if (pointer?.id === event.pointerId) {
            pointer.releasedAt = { x: event.clientX, y: event.clientY };
          }
        }}
      >
        <SelectionQuote workspaceId={ws} />
        <SplitTree
          node={layout.root}
          resize={(path, ratio) => apply(ws, { type: "resize", path, ratio })}
          render={(group, { top, topLeft, topRight }) => {
            const g = layout.groups.find((g) => g.id === group)!,
              tabs = g.tabOrder.map(id => tabsById.get(id)!),
              t = routedTab?.groupId === group ? routedTab : tabsById.get(g.activeTabId ?? ""),
              focused = group === layout.activeGroupId;
            const recentChats = new Set(
              g.recentTabIds?.filter(id => tabsById.get(id)?.contentType === "agent-session")
                .slice(-(maxIdleChats + 1)),
            );
            const terminal = () =>
              open(group, "terminal", crypto.randomUUID(), "Terminal");
            const createMenu = (
              <NewTabMenu
                agents={agents}
                repo={path}
                newChat={(agent, options) => void chat(group, agent, options)}
                newAgentTerminal={(agent, options) =>
                  void agentTerminal(group, agent, options)
                }
                newTerminal={terminal}
                newMarkdown={() => newMarkdown(group)}
                openMarkdown={() => setPicker(group)}
                openFile={(file) => open(group, "editor", file, file.split("/").pop() || file)}
              />
            );
            const paneMenu = <QuickCommandMenu workspaceId={ws} tab={t} />;
            return (
              <section
                key={group}
                tabIndex={-1}
                data-tab-pane={group}
                data-focused={focused}
                data-editor-active={t?.contentType === "editor" || t?.contentType === "diff" || undefined}
                className="workspace-pane"
                onPointerDownCapture={() => {
                  if (!focused) dispatch({ type: "focus", group });
                }}
              >
                <TabBar
                  top={top && !nested}
                  topLeft={topLeft && !nested}
                  leading={topLeft && workspace && !nested ? menu => <WorkspaceLead workspace={workspace} menu={menu} /> : undefined}
                  trailing={topRight && !nested ? <TabBarActions /> : undefined}
                  agents={agents}
                  groups={layout.groups}
                  group={g}
                  tabs={tabs}
                  focused={focused}
                  showCreate={menu === group}
                  onCreate={(o) => setMenu(o ? group : "")}
                  createMenu={createMenu}
                  paneMenu={paneMenu}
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
                    const selected = tab.id === t?.id;
                    if (!selected && tab.contentType === "agent-session" &&
                        recentChats.size > maxIdleChats && !recentChats.has(tab.id) && warmTab !== tab.id) return null;
                    if (tab.contentType === "agent-session") return (
                      <ChatTab
                        key={tab.id}
                        group={group}
                        threadId={tab.entityId}
                        linkedWorkspaceId={tab.location?.linkedWorkspaceId}
                        selected={selected}
                        focused={focused}
                        warm={warmTab === tab.id}
                        renderChat={renderChat}
                        forkTerminal={forkTerminal}
                      />
                    );
                    const Icon = tabIcons[tab.contentType];
                    return (
                      <TabActivity key={tab.id} selected={selected}>
                        {tab.contentType === "terminal" ? (
                          <Suspense fallback={null}>
                            <TerminalPane
                              tab={tab}
                              focused={focused && selected}
                              visible={selected}
                            />
                          </Suspense>
                        ) : tab.contentType === "editor" ? (
                          <Suspense fallback={<SkeletonCode className="h-full bg-editor-surface" />}>
                            <Editor tab={tab} />
                          </Suspense>
                        ) : tab.contentType === "diff" && parseFileDiffEntity(tab.entityId) ? (
                          <Suspense fallback={<SkeletonCode className="h-full bg-editor-surface" />}>
                            <FileDiff tab={tab} repo={path} />
                          </Suspense>
                        ) : tab.contentType === "diff" ? (
                          <Suspense fallback={<SkeletonCode className="h-full bg-editor-surface" />}>
                            <CombinedDiff
                              tab={tab}
                              repo={path}
                              agents={agents}
                            />
                          </Suspense>
                        ) : tab.contentType === "git-graph" ? (
                          <GitGraph workspaceId={ws} />
                        ) : tab.contentType === "task-overview" ? (
                          <TaskOverview workspaceId={ws} agents={agents} />
                        ) : (
                          <div className="workspace-placeholder">
                            <Icon size={28} />
                            <span>{tab.customLabel ?? tab.label}</span>
                          </div>
                        )}
                      </TabActivity>
                    );
                  })}
                  {!t && workspace?.pathUnavailable && <UnavailableFolder projectId={workspace.projectId} path={workspace.path} />}
                  {!t && !creatingDefaultChat && !startsChat && !workspace?.pathUnavailable && (
                    <SplitPaneLanding
                      path={path}
                      agent={workspaceSettings(ws).provider}
                      agents={agents}
                      focused={focused}
                      newChat={(agent) => void chat(group, agent)}
                      openFile={(file) => openFile(group, file)}
                      closePane={
                        layout.groups.length > 1
                          ? () => action(group, "close-pane")
                          : undefined
                      }
                      run={(op) => {
                        if (op === "create") setMenu(group);
                        if (op === "terminal") terminal();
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
                  <PaneDropOverlay group={group} />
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
      {createPortal(
        <DragOverlay dropAnimation={null} transition="none" style={{ pointerEvents: "none" }}>
          {draggedTab && <div className="workspace-tab-preview" aria-hidden="true">{draggedTab}</div>}
        </DragOverlay>,
        document.body,
      )}
    </DndContext>
  );
}
