import { currentLanguage } from "../../../shared/i18n/language";

export function formatDuration(seconds: number, hoursPerDay = 0, language = currentLanguage()) {
  const [d, h, m] = language === "ru" ? ["д", "ч", "м"] : ["d", "h", "m"];
  let minutes = Math.max(0, Math.round(seconds / 60));
  const parts: string[] = [];
  const day = Math.round(hoursPerDay * 60);
  if (day && minutes >= day) {
    parts.push(Math.floor(minutes / day) + d);
    minutes %= day;
  }
  if (minutes >= 60) parts.push(Math.floor(minutes / 60) + h);
  if (minutes % 60) parts.push((minutes % 60) + m);
  return parts.join(" ") || "0" + h;
}

export function parseDuration(text: string, hoursPerDay = 8): number | null {
  const value = text.trim().toLowerCase().replace(/,/g, ".");
  if (!value) return null;
  if (/^\d+(\.\d+)?$/.test(value)) return Math.round(Number(value) * 60) * 60;
  const match = value.match(/^(?:(\d+(?:\.\d+)?)\s*[dд])?\s*(?:(\d+(?:\.\d+)?)\s*[hч])?\s*(?:(\d+)\s*(?:min|мин|[mм]))?$/);
  if (!match || !match.slice(1).some(Boolean)) return null;
  return Math.round(Number(match[1] ?? 0) * hoursPerDay * 60 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0)) * 60;
}

export function isoDate(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function addDays(date: string, days: number) {
  const next = new Date(date + "T12:00");
  next.setDate(next.getDate() + days);
  return isoDate(next);
}

export function weekStart(date: string) {
  const day = new Date(date + "T12:00").getDay();
  return addDays(date, -((day + 6) % 7));
}

export const weekDates = (start: string) => Array.from({ length: 7 }, (_, i) => addDays(start, i));

export const isWeekend = (date: string) => [0, 6].includes(new Date(date + "T12:00").getDay());

export function workDates(from: string, to: string) {
  const dates: string[] = [];
  for (let date = from; date <= to && dates.length < 62; date = addDays(date, 1)) {
    if (!isWeekend(date)) dates.push(date);
  }
  return dates;
}

export const formatDay = (date: string) =>
  new Date(date + "T12:00").toLocaleDateString(currentLanguage(), { day: "2-digit", month: "2-digit" });

export const formatWeekday = (date: string) =>
  new Date(date + "T12:00").toLocaleDateString(currentLanguage(), { weekday: "short" });
