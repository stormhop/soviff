import { msg } from "../../../../shared/i18n/use-translate";
import { currentLanguage } from "../../../../shared/i18n/language";
export function formatActivityDuration(startedAt: string, endedAt?: string) {
  const started = Date.parse(startedAt);
  const ended = Date.parse(endedAt || startedAt);
  const seconds =
    Number.isFinite(started) && Number.isFinite(ended)
      ? Math.max(0, Math.round((ended - started) / 1000))
      : 0;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return minutes ? msg("{{minutes}} min {{seconds}} s", { minutes, seconds: remainder }) : msg("{{seconds}} s", { seconds: remainder });
}

export function formatDurationMs(ms?: number) {
  if (!ms || ms <= 0) return "";
  if (ms < 1000) return msg("{{value}}ms", { value: Math.round(ms) });
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return msg("{{value}}s", { value: seconds });
  const minutes = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem ? msg("{{minutes}}m {{seconds}}s", { minutes, seconds: rem }) : msg("{{value}}m", { value: minutes });
}

export function summarizeActivity(
  startedAt: string,
  endedAt: string | undefined,
  commandCount: number,
) {
  const commands = Math.max(0, Math.floor(commandCount));
  return msg("Worked for {{duration}}, {{commands}}", { duration: formatActivityDuration(startedAt, endedAt), commands: msg("{{count}} commands", { count: commands, defaultValue_one: "{{count}} command" }) });
}

export type TurnActivityCounts = {
  cmds: number;
  edits: number;
  reads: number;
  searches: number;
  mcp: number;
  web: number;
};

export function summarizeTurnActivity(
  startedAt: string,
  endedAt: string | undefined,
  status: string,
  counts: TurnActivityCounts,
) {
  const dur = formatActivityDuration(startedAt, endedAt);
  const prefix =
    status === "stopped"
      ? msg("Interrupted after {{duration}}", { duration: dur })
      : status === "failed"
        ? msg("Failed after {{duration}}", { duration: dur })
        : msg("Worked for {{duration}}", { duration: dur });
  const parts: string[] = [];
  if (counts.edits > 0) parts.push(msg("{{count}} edits", { count: counts.edits, defaultValue_one: "{{count}} edit" }));
  if (counts.cmds > 0) parts.push(msg("{{count}} commands", { count: counts.cmds, defaultValue_one: "{{count}} command" }));
  const explored = counts.reads + counts.searches + counts.web;
  if (explored > 0) parts.push(msg("{{count}} lookups", { count: explored, defaultValue_one: "{{count}} lookup" }));
  if (counts.mcp > 0) parts.push(msg("{{count}} tools", { count: counts.mcp, defaultValue_one: "{{count}} tool" }));
  return parts.length ? `${prefix} · ${parts.join(", ")}` : prefix;
}

export function formatMessageTimestamp(iso?: string, nowMs = Date.now(), fallback?: string) {
  const parse = (value?: string) => value && !value.startsWith("0001-01-01T00:00:00") ? Date.parse(value) : NaN;
  const primary = parse(iso);
  const ms = Number.isFinite(primary) ? primary : parse(fallback);
  if (!Number.isFinite(ms)) return "";
  const date = new Date(ms);
  const now = new Date(nowMs);
  const timeStr = date.toLocaleTimeString(currentLanguage(), { hour: "numeric", minute: "2-digit" });
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return timeStr;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return msg("Yesterday {{time}}", { time: timeStr });
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.toLocaleDateString(currentLanguage(), { month: "short", day: "numeric" })}, ${timeStr}`;
  }
  return `${date.toLocaleDateString(currentLanguage(), { year: "numeric", month: "short", day: "numeric" })}, ${timeStr}`;
}
