import { memberState } from "../../entities/work-task/model/work-tasks";
import type { Project, Workspace } from "../../entities/workspace/model/generated-workspace";
import type { TaskMemberStatus } from "../../shared/api/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { statusPriority } from "../sidebar/ui/SidebarStatus";

const ranks: Record<string, number> = { needs: 2, blocked: 2, working: 1 };

export function orderTasks<T extends { task: Project; state: string; active: string }>(rows: T[]) {
  const rank = (row: T) => ranks[row.state] ?? 0;
  return rows.sort((a, b) =>
    rank(b) - rank(a) ||
    (rank(a) ? b.task.addedAt.localeCompare(a.task.addedAt) : b.active.localeCompare(a.active)) ||
    a.task.id.localeCompare(b.task.id));
}

function pushed(members: Workspace[], status: Record<string, TaskMemberStatus>) {
  const known = members.flatMap((member) => status[member.id] ?? []);
  const files = known.reduce((sum, item) => sum + item.files, 0);
  const commits = known.reduce((sum, item) => sum + item.commits, 0);
  if (files) return msg("uncommitted: {{files}}", { files: msg("{{count}} files", { count: files, defaultValue_one: "{{count}} file" }) });
  if (commits) return msg("unpushed commits: {{count}}", { count: commits });
  if (!known.length) return "";
  return known.some((item) => item.pushed) ? msg("pushed") : msg("no changes");
}

export function taskProgress(chats: string, members: Workspace[], status?: Record<string, TaskMemberStatus>) {
  const states = members.map(memberState);
  const stuck = states.some((state) => state === "failed" || state === "waiting" || state === "missing");
  if (stuck && statusPriority(chats) < statusPriority("needs")) return { state: "needs", progress: msg("needs attention") };
  if (chats === "needs" || chats === "blocked") return { state: chats, progress: msg("waiting for you") };
  if (chats === "working") return { state: chats, progress: msg("the agent is working") };
  if (chats === "failed") return { state: chats, progress: msg("the agent failed") };
  if (states.includes("creating")) return { state: chats, progress: msg("preparing") };
  if (chats === "unread") return { state: chats, progress: msg("new answer") };
  return { state: chats, progress: status ? pushed(members, status) : "" };
}
