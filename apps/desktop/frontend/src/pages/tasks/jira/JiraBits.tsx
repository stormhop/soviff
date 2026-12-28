import { Bookmark, Bug, Check, ChevronsDown, ChevronsUp, Equal, Minus, CircleHelp, GitFork, Zap } from "lucide-react";
import { AvatarImage } from "../TaskImage";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import { jiraIssueKind, jiraPriorityTone } from "./helpers";
import type { JiraIssue, JiraStatus, JiraUser } from "./types";
import "./jira.css";

const kindIcons = { story: Bookmark, bug: Bug, task: Check, subtask: GitFork, epic: Zap, question: CircleHelp };

export function IssueTypeIcon({ name = "", subtask }: { name?: string; subtask?: boolean }) {
  const kind = jiraIssueKind(name, subtask);
  const Icon = kindIcons[kind];
  return (
    <span className="jira-kind" data-kind={kind} role="img" aria-label={name || kind}>
      <Icon />
    </span>
  );
}

export function PriorityIcon({ name }: { name?: string }) {
  if (!name) return null;
  const tone = jiraPriorityTone(name);
  const Icon = tone.endsWith("-low") ? ChevronsDown : tone.endsWith("-medium") ? Equal : tone.endsWith("-high") ? ChevronsUp : Minus;
  return <Icon role="img" aria-label={name} className={cn("size-3.5 shrink-0", tone)} />;
}

export function initials(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function Person({ user, siteId = "", compact }: { user: Pick<JiraUser, "displayName" | "avatarUrl">; siteId?: string; compact?: boolean }) {
  const name = user.displayName;
  const accessibleName = name || msg("Unknown");
  const source = user.avatarUrl && "/api/jira/avatar?" + new URLSearchParams({ site: siteId, url: user.avatarUrl });
  const avatar = (
    <span className="jira-avatar" role={compact ? "img" : undefined} aria-label={compact ? accessibleName : undefined} aria-hidden={compact ? undefined : true}>
      <AvatarImage src={source} initials={initials(accessibleName)} />
    </span>
  );
  if (compact) return avatar;
  return <span className="flex min-w-0 items-center gap-1.5">{avatar}<span className="truncate">{name}</span></span>;
}

export function StatusPill({ status }: { status: Pick<JiraStatus, "name" | "categoryKey"> }) {
  return <span className="jira-status" data-category={status.categoryKey}><span className="truncate">{status.name}</span></span>;
}

export function EpicChip({ epic }: { epic: NonNullable<JiraIssue["epic"]> }) {
  return <span className="jira-epic">{epic.title || epic.key}</span>;
}
