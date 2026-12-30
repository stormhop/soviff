const pad = (value: number, size = 2) => String(value).padStart(size, "0");
const noon = (date: string) => new Date(date + "T12:00");

export function isoDate(date: Date) {
  return [pad(date.getFullYear(), 4), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
}

export function validDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = noon(date);
  return Number.isFinite(parsed.getTime()) && isoDate(parsed) === date;
}

export function addDays(date: string, days: number) {
  const next = noon(date);
  next.setDate(next.getDate() + days);
  return isoDate(next);
}

export function addMonths(date: string, months: number) {
  const next = noon(date);
  const day = next.getDate();
  next.setDate(1);
  next.setMonth(next.getMonth() + months);
  next.setDate(Math.min(day, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()));
  return isoDate(next);
}

export function weekStart(date: string) {
  return addDays(date, -((noon(date).getDay() + 6) % 7));
}

export function monthDays(date: string) {
  const start = weekStart(date.slice(0, 8) + "01");
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

export function parseClock(text: string) {
  const match = text.trim().match(/^(\d{1,2})(?:[:.\s]?(\d{2}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  return hours < 24 && minutes < 60 ? pad(hours) + ":" + pad(minutes) : null;
}

export function shiftClock(time: string, minutes: number) {
  const [hours, rest] = time.split(":").map(Number);
  const total = (hours * 60 + rest + minutes + 1440) % 1440;
  return pad(Math.floor(total / 60)) + ":" + pad(total % 60);
}

export function toLocalDateTime(value: string) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return "";
  return isoDate(date) + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

export function fromLocalDateTime(value: string) {
  return value ? new Date(value).toISOString() : "";
}
