import type { WorkspaceLayout } from "../../entities/workspace-layout/model/layout";

type TabDropZone = "left" | "right" | "up" | "down" | "center";

export type TabDropTarget = {
  group: string;
  zone?: TabDropZone;
  before?: string;
};

export function tabDropId(target: TabDropTarget) {
  if (target.zone) return "pane:" + target.group;
  if (target.before) return "before:" + target.before;
  return "strip:" + target.group;
}

export function resolveTabDropTarget(
  workspace: HTMLElement | null,
  point: { x: number; y: number },
  layout: WorkspaceLayout,
  sourceGroup: string,
): TabDropTarget | undefined {
  const hit = workspace?.ownerDocument.elementFromPoint(point.x, point.y);
  const pane = hit?.closest<HTMLElement>("[data-tab-pane]");
  const group = pane?.dataset.tabPane;
  if (!pane || !group || !workspace?.contains(pane)) return;

  if (hit?.closest(".workspace-tab-bar")) {
    return { group, before: hit.closest<HTMLElement>("[data-tab-id]")?.dataset.tabId };
  }

  const body = hit?.closest(".workspace-pane-body");
  if (!body) return;
  const source = layout.groups.find((candidate) => candidate.id === sourceGroup);
  if (!source) return;
  if (layout.groups.length < 6 && (sourceGroup !== group || source.tabOrder.length > 1)) {
    const rect = body.getBoundingClientRect();
    const x = point.x - rect.left;
    const y = point.y - rect.top;
    if (x < rect.width * 0.2) return { group, zone: "left" };
    if (x > rect.width * 0.8) return { group, zone: "right" };
    if (y < rect.height * 0.2) return { group, zone: "up" };
    if (y > rect.height * 0.8) return { group, zone: "down" };
  }
  if (sourceGroup !== group) return { group, zone: "center" };
}
