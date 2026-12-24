import { msg } from "../../../shared/i18n/use-translate";

export type WorkspaceStatus = { id: string; label: string; color: string; icon: string };

const defaultStatuses: WorkspaceStatus[] = [
  { id: "todo", label: "Todo", color: "neutral", icon: "circle" },
  { id: "in-progress", label: "In progress", color: "amber", icon: "progress" },
  { id: "in-review", label: "In review", color: "green", icon: "review" },
  { id: "completed", label: "Done", color: "sand", icon: "done" },
];

export function workspaceStatusDefinitions(assigned: (string | undefined)[] = []) {
  const definitions = new Map(defaultStatuses.map((status) => [status.id, status]));
  for (const id of assigned) {
    if (!id || definitions.has(id)) continue;
    definitions.set(id, {
      id,
      label: id.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase()),
      color: "neutral",
      icon: "dot",
    });
  }
  return [...definitions.values()];
}

export function workspaceStatusLabel(status: WorkspaceStatus) {
  return defaultStatuses.some((item) => item.id === status.id) ? msg(status.label) : status.label;
}

export function workspaceStatusId(assigned: string | undefined, statuses: WorkspaceStatus[]) {
  return assigned && statuses.some((status) => status.id === assigned) ? assigned : "in-progress";
}
