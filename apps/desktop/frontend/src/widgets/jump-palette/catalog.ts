import { msg } from "../../shared/i18n/use-translate";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import {
  useTabsStore,
  apply,
  currentLayout,
  loadLayout,
  makeTab,
} from "../../entities/workspace-layout/model/tabs-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { outsideActiveSpace } from "../../entities/space/model/spaces";
import { spaceOrder, type Target } from "./ranking";
const focusKey = "soviff.jump.workspaceFocus";
function readFocus(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(focusKey) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
export function recordWorkspaceFocus(workspace: string) {
  const times = readFocus();
  localStorage.setItem(
    focusKey,
    JSON.stringify({ ...times, [workspace]: Date.now() }),
  );
}
export function catalog() {
  const times = readFocus();
  const projects = useProjectsStore.getState().byId;
  const workspaces = useWorkspacesStore.getState().byId;
  const tabs = useTabsStore.getState().tabsByWorktree;
  const threads = useThreadsStore.getState().threadsById;
  const route = useRouterStore.getState().route;
  const outside = outsideActiveSpace();
  const targets: Target[] = [];
  const chatIds = new Set<string>();
  for (const w of Object.values(workspaces)) {
    const p = projects[w.projectId];
    if (!p || p.hiddenAt || w.isArchived) continue;
    const info = {
      project: p.id,
      outside: outside(p.id),
      workspace: w.id,
      current: route.screen === "workspaces" && route.workspaceId === w.id,
    };
    const detail = p.displayName + " / " + w.displayName;
    const review =
      w.linkedItems?.filter((x) =>
        /review|pull|merge|^(pr|mr)$/i.test(x.type),
      ) ?? [];
    const reviews = review.map(
      (r) => (r.provider.toLowerCase() === "gitlab" ? "!" : "#") + r.number,
    );
    if(w.review) reviews.push((w.review.provider==="GitLab"?"!":"#")+w.review.number);
    targets.push({
      ...info,
      id: "ws:" + w.id,
      title: w.displayName,
      detail: [p.displayName, w.branch, ...reviews].filter(Boolean).join(" / "),
      section: "Workspaces",
      reviews,
      extra: [
        p.displayName + "/" + w.branch,
        ...review.map((r) => r.title),
      ].join(" "),
      time: (tabs[w.id] ?? []).reduce(
        (time, t) => Math.max(time, t.lastFocusedAt ?? 0),
        times[w.id] ?? 0,
      ),
    });
    for (const t of tabs[w.id] ?? []) {
      const chat =
        t.contentType === "agent-session" ? threads[t.entityId] : undefined;
      if (chat?.archived) continue;
      if (chat) chatIds.add(chat.id);
      targets.push({
        ...info,
        id: w.id + ":" + t.id,
        tab: t.id,
        entity: t.entityId,
        kind: t.contentType,
        agent: chat?.provider,
        section: "Open Tabs",
        title: t.customLabel || chat?.title || t.generatedLabel || t.label,
        detail,
        extra: [t.contentType, w.branch, chat?.provider].join(" "),
        time: Math.max(
          t.lastFocusedAt ?? t.createdAt,
          Date.parse(chat?.updatedAt ?? "") || 0,
        ),
        status: chat?.status ?? "idle",
        active:
          info.current && route.screen === "workspaces" && route.tabId === t.id,
      });
    }
  }
  for (const chat of Object.values(threads)) {
    const w = workspaces[chat.workspaceId ?? ""],
      p = w && projects[w.projectId];
    if (
      !w ||
      !p ||
      w.isArchived ||
      p.hiddenAt ||
      chat.archived ||
      chatIds.has(chat.id)
    )
      continue;
    targets.push({
      id: "chat:" + chat.id,
      entity: chat.id,
      kind: "agent-session",
      agent: chat.provider,
      workspace: w.id,
      project: p.id,
      outside: outside(p.id),
      section: "Chats",
      title: chat.title || msg("Chat"),
      detail: p.displayName + " / " + w.displayName,
      extra: [w.branch, chat.provider].join(" "),
      time: Date.parse(chat.updatedAt),
      status: chat.status,
    });
  }
  const groups = new Set<string>();
  const ordered = Object.values(projects).sort((a, b) =>
    spaceOrder({ outside: outside(a.id) }, { outside: outside(b.id) }));
  for (const p of ordered) {
    if (p.hiddenAt) continue;
    const w =
      targets.find(
        (t) =>
          t.project === p.id &&
          t.section === "Workspaces" &&
          workspaces[t.workspace!].isMain,
      ) ?? targets.find((t) => t.project === p.id);
    if (w) {
      targets.push({
        id: "project:" + p.id,
        project: p.id,
        outside: outside(p.id),
        workspace: w.workspace,
        title: p.displayName,
        detail: msg("Project"),
        section: "Projects & Groups",
      });
      if (p.projectGroupId && !groups.has(p.projectGroupId)) {
        groups.add(p.projectGroupId);
        targets.push({
          id: "group:" + p.projectGroupId,
          project: p.id,
          outside: outside(p.id),
          workspace: w.workspace,
          title: p.projectGroupName || p.projectGroupId,
          detail: msg("Project group"),
          section: "Projects & Groups",
        });
      }
    }
  }
  return targets;
}
export async function activateTarget(row: Target, split = false) {
  const ws = row.workspace;
  if (!ws) return;
  await loadLayout(ws);
  const layout = currentLayout(ws)!;
  let group = layout.activeGroupId;
  let tab = layout.tabs.find(
    (t) =>
      t.id === row.tab ||
      (row.entity && t.entityId === row.entity && t.contentType === row.kind),
  );
  if (split && layout.groups.length < 6) {
    const next = crypto.randomUUID();
    apply(ws, {
      type: "split",
      group,
      newGroup: next,
      direction: "horizontal",
      id: tab?.id,
    });
    group = next;
  }
  if (!tab && row.kind === "agent-session" && row.entity) {
    tab = makeTab(ws, group, "agent-session", row.entity, row.title);
    apply(ws, { type: "open", tab });
  }
  useRouterStore
    .getState()
    .navigate({ screen: "workspaces", workspaceId: ws, tabId: tab?.id });
}
