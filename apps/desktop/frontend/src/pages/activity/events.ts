import type { Activity } from "../../shared/api/activity";
import { plainText } from "../../shared/lib/markdown-text";
import { msg } from "../../shared/i18n/use-translate";

export const activityStatuses = ["All", "Needs you", "To do", "Done", "Failed"] as const;

export function activityContext(project?: string, workspace?: string) {
  return project && workspace && project !== workspace ? project + " · " + workspace : project || workspace;
}

const serviceActions: Record<string, () => string> = {
  "service.comment": () => msg("New comment"),
  "service.mention": () => msg("You were mentioned"),
  "service.review": () => msg("Your review is requested"),
  "service.reviewed": () => msg("Review submitted"),
  "service.assigned": () => msg("Assigned to you"),
  "service.checks.failed": () => msg("Checks failed"),
  "service.conflict": () => msg("Cannot be merged"),
  "service.merged": () => msg("Merged"),
  "service.status": () => msg("Status changed"),
};

export function serviceAction(a: Activity, withActor = true) {
  const count = a.count ?? 1;
  const action = a.kind === "service.comment" && count > 1 ? msg("New comments: {{count}}", { count }) : (serviceActions[a.kind]?.() ?? msg("New activity"));
  return withActor && a.actor ? action + " · " + a.actor : action;
}

export function activityCopy(a: Activity) {
  if (a.service) return { ...a, body: plainText(a.body) };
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
