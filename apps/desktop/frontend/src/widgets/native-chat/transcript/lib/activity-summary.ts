import { msg } from "../../../../shared/i18n/use-translate";
import { currentLanguage } from "../../../../shared/i18n/language";
export function formatDurationMs(ms?: number) {
  if (!ms || ms <= 0) return "";
  if (ms < 1000) return msg("{{value}}ms", { value: Math.round(ms) });
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return msg("{{value}}s", { value: seconds });
  const minutes = Math.floor(seconds / 60);
  const rem = seconds % 60;
  if (minutes < 60) return rem ? msg("{{minutes}}m {{seconds}}s", { minutes, seconds: rem }) : msg("{{value}}m", { value: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return msg("{{hours}}h {{minutes}}m", { hours, minutes: minutes % 60 });
  return msg("{{days}}d {{hours}}h", { days: Math.floor(hours / 24), hours: hours % 24 });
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
