import type { Activity } from "../../shared/api/activity";
import { msg } from "../../shared/i18n/use-translate";

export const activityStatuses = ["All", "Needs you", "To do", "Done", "Failed"] as const;

export function activityContext(project?: string, workspace?: string) {
  return project && workspace && project !== workspace ? project + " · " + workspace : project || workspace;
}

export function activityCopy(a: Activity) {
  return {
    ...a,
    title: a.kind === "bell" ? msg(a.title) : a.title,
    body: a.kind === "completed" || a.kind === "failed" ? msg(a.body) : a.body,
  };
}

export function category(a: Activity) {
  if (a.resolvedAt) return "Done";
  if (["question", "approval"].includes(a.kind)) return "Needs you";
  if (a.kind.includes("failed")) return "Failed";
  return a.readAt ? "Done" : "To do";
}
