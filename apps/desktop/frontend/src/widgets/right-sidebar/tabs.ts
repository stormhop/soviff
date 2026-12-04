import {
  apply,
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
  if (type === "editor") {
    void import("../editor/Editor").catch(() => undefined);
    void import("../editor/document").then(({ prefetchFileDocument }) =>
      prefetchFileDocument(ws, entity),
    ).catch(() => undefined);
  } else if (type === "diff") {
    void (entity.startsWith("file:diff:")
      ? import("../diff/FileDiff")
      : import("../diff/CombinedDiff")).catch(() => undefined);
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
  const tab = existing ?? makeTab(ws, group, type, entity, label);
  if (existing) {
    if (location) apply(ws, { type: "patch", id: tab.id, patch: { location } });
    if (!preview && existing.isPreview)
      apply(ws, { type: "patch", id: tab.id, patch: { isPreview: false } });
    apply(ws, { type: "focus", group: tab.groupId, id: tab.id });
  } else
    apply(ws, {
      type: "open",
      tab: {
        ...tab,
        location,
        isPreview: preview && tabPreferences().reusePreview,
      },
    });
  useRouterStore
    .getState()
    .navigate({ screen: "workspaces", workspaceId: ws, tabId: tab.id }, { replace: replaceRoute });
}
