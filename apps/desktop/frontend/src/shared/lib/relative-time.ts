import { currentLanguage } from "../i18n/language";
import { msg } from "../i18n/use-translate";

export function relativeTime(iso: string, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return msg("now");
  const space = currentLanguage() === "ru" ? " " : "";
  if (s < 3600) return Math.floor(s / 60) + space + msg("m");
  if (s < 86400) return Math.floor(s / 3600) + space + msg("h");
  if (s < 172800) return msg("yesterday");
  if (s < 604800) return Math.floor(s / 86400) + space + msg("d");
  if (new Date(t).getFullYear() !== new Date(now).getFullYear())
    return new Date(t).toLocaleDateString(currentLanguage(), {
      year: "2-digit",
      month: "2-digit",
      day: "2-digit",
    });
  return new Date(t).toLocaleDateString(currentLanguage(), {
    month: "short",
    day: "numeric",
  });
}
