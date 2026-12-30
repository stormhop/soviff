import { useContext, type CSSProperties } from "react";
import {
  Check,
  CircleCheckBig,
  CircleDashed,
  CirclePause,
  CircleSlash,
  CircleX,
  Clock3,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  SkipForward,
  TriangleAlert,
} from "lucide-react";
import { msg, t } from "../../../shared/i18n/english";
import { Hint } from "../../../shared/ui/Hint";
import { AvatarImage } from "../TaskImage";
import type { Participant, Task } from "../data";
import { GitLabMedia, avatarImages } from "./media";
import { ciGroup } from "./filters";
import type { CardMember } from "./merge-card";

export function runStatus(status?: string) {
  switch (status?.toLowerCase()) {
    case "success":
    case "passed":
      return { label: msg("Passed"), tone: "success", Icon: CircleCheckBig };
    case "error":
    case "failure":
    case "failed":
      return { label: msg("Failed"), tone: "failed", Icon: CircleX };
    case "cancelled":
    case "canceled":
      return { label: msg("Canceled"), tone: "muted", Icon: CircleSlash };
    case "skipped":
      return { label: msg("Skipped"), tone: "muted", Icon: SkipForward };
    case "expected":
      return { label: msg("Expected"), tone: "warning", Icon: Clock3 };
    case "none":
      return { label: msg("No checks"), tone: "muted", Icon: CircleDashed };
    case "approval":
      return { label: msg("Waiting for approval"), tone: "warning", Icon: CirclePause };
    case "manual":
      return { label: msg("Manual"), tone: "warning", Icon: CirclePause };
    case "running":
      return { label: t("gitlab.processing", "Running"), tone: "running", Icon: CircleDashed };
    case "created":
      return { label: msg("Created"), tone: "muted", Icon: Clock3 };
    case "scheduled":
      return { label: msg("Scheduled"), tone: "muted", Icon: Clock3 };
    case "preparing":
      return { label: msg("Preparing"), tone: "running", Icon: Clock3 };
    default:
      return ciGroup(status) === "running"
        ? { label: msg("Pending"), tone: "warning", Icon: Clock3 }
        : { label: status || msg("No pipeline"), tone: "muted", Icon: CircleDashed };
  }
}

export function PipelineStatus({
  status,
  compact,
  allowFailure,
}: {
  status?: string;
  compact?: boolean;
  allowFailure?: boolean;
}) {
  const { Icon, tone, label } = runStatus(status);
  const optional = allowFailure && tone === "failed";
  const text = optional ? msg("Allowed to fail") : label;
  const content = (
    <span
      className={compact ? "gl-state gl-icon" : "gl-state"}
      data-tone={optional ? "warning" : tone}
      role={compact ? "img" : undefined}
      aria-label={compact ? text : undefined}
    >
      {optional ? <TriangleAlert /> : <Icon />}
      {!compact && text}
    </span>
  );
  return compact ? <Hint label={text}>{content}</Hint> : content;
}

export function MergeState({ item, compact = false }: { item: Task; compact?: boolean }) {
  const state = item.state.toLowerCase();
  const [Icon, label, tone] =
    state === "merged"
      ? ([GitMerge, msg("Merged"), "merged"] as const)
      : state === "closed"
        ? ([GitPullRequestClosed, t("gitlab.state.closed", "Closed"), "failed"] as const)
        : state === "draft"
          ? ([GitPullRequestDraft, msg("Draft"), "muted"] as const)
          : item.conflicts
            ? ([TriangleAlert, msg("Conflicts"), "warning"] as const)
            : ([GitPullRequest, t("gitlab.state.open", "Open"), "success"] as const);
  if (compact)
    return (
      <Hint label={label}>
        <span className="gl-state gl-icon" data-tone={tone} role="img" aria-label={label}>
          <Icon />
        </span>
      </Hint>
    );
  return (
    <span className="gl-state" data-tone={tone}>
      <Icon />
      {label}
    </span>
  );
}

export function GitLabAvatar({
  user,
  name,
  url,
  avatar,
  approved,
  member,
}: {
  user: string;
  name: string;
  url: string;
  avatar?: string;
  approved?: boolean;
  member?: CardMember;
}) {
  const images = avatarImages(avatar, url, useContext(GitLabMedia), user);
  const parts = name.split(/[\s._-]/).filter(Boolean);
  const initials = (parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2)).toUpperCase();
  return (
    <span className="gl-avatar" data-hue={((user || name).charCodeAt(0) + (user || name).length) % 4}>
      <AvatarImage {...images} initials={initials} />
      {approved ? (
        <Check className="gl-approved" aria-hidden />
      ) : (
        (member?.canMerge === false || member?.review === "requested_changes") && (
          <TriangleAlert className="gl-cannot-merge" aria-hidden />
        )
      )}
    </span>
  );
}

export function GitLabPerson({
  user,
  item,
  info,
  showName = false,
  approved = false,
  member,
}: {
  user: string;
  item: Task;
  info?: Participant;
  showName?: boolean;
  approved?: boolean;
  member?: CardMember;
}) {
  const details = item.participants?.[user];
  const name = info?.name || details?.name || user;
  const title = (name === user ? "" : name + " ") + "@" + user + 
    (approved ? " · " + msg("Approved") : "") +
    (member?.review === "requested_changes" ? " · " + msg("Requested changes") : "") +
    (member?.canMerge === false ? " · " + msg("Cannot merge") : "");
  return (
    <Hint label={title}>
      <span className="gl-person" aria-label={title}>
        <GitLabAvatar
          user={user}
          name={name}
          url={item.url}
          avatar={info?.avatarUrl || details?.avatarUrl}
          approved={approved}
          member={member}
        />
        {showName && <span className="truncate">{name}</span>}
      </span>
    </Hint>
  );
}

export function GitLabPeople({
  item,
  users,
  approvedBy,
  members,
  expanded,
}: {
  item: Task;
  users?: string[] | null;
  approvedBy?: string[];
  members?: Record<string, CardMember>;
  expanded?: boolean;
}) {
  if (!users?.length) return <span className="text-muted-foreground">{expanded ? msg("None") : "—"}</span>;
  const shown = expanded ? users : users.slice(0, 3);
  return (
    <span className={expanded ? "gl-people gl-people-full" : "gl-people"}>
      {shown.map((user) => (
        <GitLabPerson key={user} item={item} user={user} showName={expanded} approved={approvedBy?.includes(user)} member={members?.[user]} />
      ))}
      {shown.length < users.length && (
        <Hint label={users.slice(shown.length).join(", ")}>
          <span className="gl-more">+{users.length - shown.length}</span>
        </Hint>
      )}
    </span>
  );
}

export function GitLabLabels({
  labels,
  colors,
  all,
}: {
  labels: string[] | null;
  colors?: Record<string, string>;
  all?: boolean;
}) {
  if (!labels?.length) return null;
  const shown = all ? labels : labels.slice(0, 2);
  return (
    <span className="gl-labels">
      {shown.map((label) => {
        const color = colors?.[label];
        const scope = label.lastIndexOf("::");
        const style =
          color && /^[a-f0-9]{6}$/i.test(color) ? ({ "--gl-label": "#" + color } as CSSProperties) : undefined;
        return (
          <span
            className="gl-label"
            key={label}
            data-scoped={scope > 0 || undefined}
            data-hue={style ? "custom" : (label.charCodeAt(0) + label.length) % 4}
            style={style}
          >
            {scope > 0 ? <><span>{label.slice(0, scope)}</span><span className="sr-only">::</span><span>{label.slice(scope + 2)}</span></> : label}
          </span>
        );
      })}
      {labels.length > shown.length && (
        <Hint label={labels.slice(shown.length).join(", ")}>
          <span>+{labels.length - shown.length}</span>
        </Hint>
      )}
    </span>
  );
}
