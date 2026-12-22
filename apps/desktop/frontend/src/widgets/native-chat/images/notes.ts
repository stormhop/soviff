import { msg } from "../../../shared/i18n/use-translate";
import { MAX_IMAGE_BYTES } from "../composer/model/attachments";

export type MediaNote = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  time?: number;
};

export const MAX_NOTE_FRAMES = 8;
export const MAX_NOTE_PIXELS = 33_000_000;
const MAX_EDGE = 2048;
export const markColor = "#e5484d";

export const isBox = (note: Pick<MediaNote, "width" | "height">) => note.width > 0 && note.height > 0;
export const frameKey = (time = 0) => time.toFixed(2);
export const sameFrame = (a = 0, b = 0) => Math.abs(a - b) < 0.05;

export function formatMediaTime(seconds: number, precise = false) {
  const total = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const whole = precise ? Math.floor(Math.round(total * 100) / 100) : Math.floor(total);
  const base = Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
  if (!precise) return base;
  const rest = Math.round(total * 100) % 100;
  return rest ? base + "." + String(rest).padStart(2, "0") : base;
}

export function markFromDrag(start: { x: number; y: number }, end: { x: number; y: number }, size: { width: number; height: number }) {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  const a = { x: clamp(start.x / size.width), y: clamp(start.y / size.height) };
  const b = { x: clamp(end.x / size.width), y: clamp(end.y / size.height) };
  if (Math.hypot(end.x - start.x, end.y - start.y) < 6) return { ...a, width: 0, height: 0 };
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

export function noteFrames(notes: MediaNote[]) {
  const frames = new Map<string, { time?: number; notes: { number: number; note: MediaNote }[] }>();
  notes.forEach((note, index) => {
    const key = frameKey(note.time);
    const frame = frames.get(key) ?? { time: note.time, notes: [] };
    frame.notes.push({ number: index + 1, note });
    frames.set(key, frame);
  });
  return [...frames.values()].sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
}

export function markedFileName(name: string, time?: number) {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, "") || "image";
  return base + (time === undefined ? "" : "-" + formatMediaTime(time, true).replace(/[:.]/g, "-")) + "-notes.png";
}

export function notesText(name: string, notes: MediaNote[], attached = true) {
  const line = ({ number, note }: { number: number; note: MediaNote }) => number + ". " + note.text.trim().replace(/\s*\n\s*/g, " ");
  const frames = noteFrames(notes);
  if (frames.every(frame => frame.time === undefined)) {
    const title = attached
      ? msg("Notes on {{name}} (numbered marks in the attached image):", { name })
      : msg("Notes on {{name}}:", { name });
    return [title, ...frames.flatMap(frame => frame.notes.map(line))].join("\n");
  }
  return [
    msg("Notes on {{name}}:", { name }),
    ...frames.flatMap(frame => [
      attached
        ? msg("At {{time}} ({{file}}):", { time: formatMediaTime(frame.time!, true), file: markedFileName(name, frame.time) })
        : msg("At {{time}}:", { time: formatMediaTime(frame.time!, true) }),
      ...frame.notes.map(line),
    ]),
  ].join("\n");
}

function drawMarks(context: CanvasRenderingContext2D, width: number, height: number, notes: { number: number; note: MediaNote }[]) {
  const radius = Math.max(11, Math.min(width, height) * 0.022);
  context.lineJoin = "round";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = `600 ${Math.round(radius * 1.15)}px system-ui, sans-serif`;
  for (const { number, note } of notes) {
    const x = note.x * width;
    const y = note.y * height;
    if (isBox(note)) {
      context.beginPath();
      context.rect(x, y, note.width * width, note.height * height);
      context.strokeStyle = "#ffffff";
      context.lineWidth = radius * 0.42;
      context.stroke();
      context.strokeStyle = markColor;
      context.lineWidth = radius * 0.24;
      context.stroke();
    }
    const cx = Math.min(width - radius - 2, Math.max(radius + 2, x));
    const cy = Math.min(height - radius - 2, Math.max(radius + 2, y));
    context.beginPath();
    context.arc(cx, cy, radius, 0, Math.PI * 2);
    context.fillStyle = markColor;
    context.fill();
    context.strokeStyle = "#ffffff";
    context.lineWidth = radius * 0.16;
    context.stroke();
    context.fillStyle = "#ffffff";
    context.fillText(String(number), cx, cy + radius * 0.06);
  }
}

export function captureFrame(source: HTMLVideoElement | HTMLImageElement) {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error(msg("Notes can't be drawn on this file."));
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  context.getImageData(0, 0, 1, 1);
  return canvas;
}

export async function markedFile(frame: HTMLCanvasElement, name: string, notes: { number: number; note: MediaNote }[], time?: number) {
  for (let scale = 1; scale > 0.2; scale *= 0.75) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(frame.width * scale));
    canvas.height = Math.max(1, Math.round(frame.height * scale));
    const context = canvas.getContext("2d");
    if (!context) break;
    context.drawImage(frame, 0, 0, canvas.width, canvas.height);
    drawMarks(context, canvas.width, canvas.height, notes);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    if (blob && blob.size <= MAX_IMAGE_BYTES) return new File([blob], markedFileName(name, time), { type: "image/png" });
  }
  throw new Error(msg("The marked image could not be added."));
}
