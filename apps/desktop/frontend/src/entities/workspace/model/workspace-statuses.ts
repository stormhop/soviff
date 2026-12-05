import { msg } from "../../../shared/i18n/use-translate";
import type { AppSettings } from "../../settings/model/settings-store";
import type { BoardStatus } from "../../session/model/generated";

export type WorkspaceBoardStatus = BoardStatus;

const defaultStatuses: WorkspaceBoardStatus[] = [
  { id: "todo", label: "Todo", color: "neutral", icon: "circle" },
  { id: "in-progress", label: "In progress", color: "amber", icon: "progress" },
  { id: "in-review", label: "In review", color: "green", icon: "review" },
  { id: "completed", label: "Done", color: "sand", icon: "done" },
];

export function workspaceStatusDefinitions(
  settings: Pick<AppSettings, "workspaceStatuses" | "workspaceBoardStatuses">,
  assigned: (string | undefined)[] = [],
) {
  const definitions = new Map(defaultStatuses.map((status) => [status.id, status]));
  for (const id of [...settings.workspaceStatuses.split(",").map((status) => status.trim()), ...assigned]) {
    if (!id || definitions.has(id)) continue;
    definitions.set(id, {
      id,
      label: id.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase()),
      color: "neutral",
      icon: "dot",
    });
  }
  const ordered = settings.workspaceBoardStatuses ?? [];
  for (const status of ordered) definitions.set(status.id, status);
  const ids = new Set([...ordered.map((status) => status.id), ...definitions.keys()]);
  return [...ids].map((id) => definitions.get(id)!);
}

export function workspaceStatusLabel(status: WorkspaceBoardStatus) {
  const builtIn = defaultStatuses.find((item) => item.id === status.id);
  return builtIn?.label === status.label ? msg(status.label) : status.label;
}

export function workspaceStatusId(assigned: string | undefined, statuses: WorkspaceBoardStatus[]) {
  if (assigned && statuses.some((status) => status.id === assigned)) return assigned;
  return statuses.find((status) => status.id === "in-progress")?.id ?? statuses[0]?.id ?? "in-progress";
}
