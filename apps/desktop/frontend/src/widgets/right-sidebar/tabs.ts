import {
  apply,
  chatLayoutWorkspace,
  currentLayout,
  loadLayout,
  makeTab,
  takeClosedTab,
  tabPreferences,
} from "../../entities/workspace-layout/model/tabs-store";
import type {
  Tab,
  TabContentType,
} from "../../entities/workspace-layout/model/layout";
import { Editor, CombinedDiff, FileDiff } from "../tab-group/file-views";
import { useRouterStore } from "../../shared/router/hash-router";

export async function openSidebarTab(
  ws: string,
  type: TabContentType,
  entity: string,
  label: string,
  preview = false,
  side = false,
  location?: Tab["location"],
  newSplit = false,
  replaceRoute = false,
) {
  if (type === "agent-session" && !side) ws = chatLayoutWorkspace(ws, entity);
  if (type === "editor") {
    void Editor.preload().catch(() => undefined);
    void import("../editor/document").then(({ prefetchFileDocument }) =>
      prefetchFileDocument(ws, entity),
    ).catch(() => undefined);
  } else if (type === "diff") {
    void (entity.startsWith("file:diff:")
      ? FileDiff.preload()
      : CombinedDiff.preload()).catch(() => undefined);
  }
  await loadLayout(ws);
  const layout = currentLayout(ws)!;
  const closed = !side ? takeClosedTab(ws, type, entity) : undefined;
  let group = closed && layout.groups.some((g) => g.id === closed.groupId)
    ? closed.groupId
    : layout.activeGroupId;
  if (side) {
    const other = (!newSplit || layout.groups.length >= 6) && layout.groups.find((g) => g.id !== group);
    if (other) group = other.id;
    else {
      const next = crypto.randomUUID();
      apply(ws, {
        type: "split",
        group,
        direction: "horizontal",
        newGroup: next,
      });
      group = next;
    }
  }
  const existing = layout.tabs.find(
    (t) =>
      t.entityId === entity &&
      t.contentType === type &&
      (!side || t.groupId === group),
  );
  const tab = existing ?? (closed && type === "agent-session"
    ? { ...closed, groupId: group, label }
    : makeTab(ws, group, type, entity, label));
  if (existing) {
    if (location) apply(ws, { type: "patch", id: tab.id, patch: { location } });
    if (!preview && existing.isPreview)
      apply(ws, { type: "patch", id: tab.id, patch: { isPreview: false } });
    apply(ws, { type: "focus", group: tab.groupId, id: tab.id });
  } else
    apply(ws, {
      type: "open",
      restorePosition: type === "agent-session" && closed?.groupId === group,
      tab: {
        ...tab,
        location: location ?? tab.location,
        isPreview: preview && tabPreferences().reusePreview,
      },
    });
  useRouterStore
    .getState()
    .navigate({ screen: "workspaces", workspaceId: ws, tabId: tab.id }, { replace: replaceRoute });
}
