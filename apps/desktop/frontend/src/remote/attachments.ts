import { useState } from "react";
import type { Upload } from "./commands";

export const maxFiles = 6;
const maxFile = 1 << 20;
const maxTotal = 3 << 20;
const photoTarget = maxTotal / maxFiles;
const sides = [2048, 1600, 1280, 960];

export type Attached = Upload & {
  id: string;
  size: number;
  preview?: string;
};
export type AttachProblem = "size" | "count" | "total" | "read";

export function fitted(width: number, height: number, side: number) {
  const scale = Math.min(1, side / Math.max(width, height));
  return [
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  ] as const;
}

export function isPhoto(file: { name: string; type: string }) {
  return (
    /^image\/(jpe?g|png|webp|hei[cf]|avif|bmp|tiff)$/.test(file.type) ||
    (!file.type && /\.(jpe?g|png|webp|hei[cf]|avif)$/i.test(file.name))
  );
}

async function encode(blob: Blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  let raw = "";
  for (let i = 0; i < data.length; i += 8192)
    raw += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(raw);
}

async function dataURL(blob: Blob) {
  return `data:${blob.type};base64,${await encode(blob)}`;
}

function draw(
  image: HTMLImageElement,
  side: number,
  type: string,
  quality: number,
) {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = fitted(
    image.naturalWidth,
    image.naturalHeight,
    side,
  );
  const context = canvas.getContext("2d")!;
  if (type === "image/jpeg") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => {
        canvas.width = canvas.height = 0;
        if (blob) resolve(blob);
        else reject(new Error("read"));
      },
      type,
      quality,
    ),
  );
}

async function photo(file: File): Promise<Omit<Attached, "id">> {
  const image = new Image();
  image.src = await dataURL(file);
  await image.decode();
  const preview = await dataURL(await draw(image, 96, "image/jpeg", 0.7));
  if (file.type === "image/png" && file.size <= photoTarget)
    return {
      name: file.name,
      data: await encode(file),
      size: file.size,
      preview,
    };
  for (const side of sides)
    for (const quality of [0.85, 0.7]) {
      const blob = await draw(image, side, "image/jpeg", quality);
      if (blob.size > photoTarget) continue;
      return {
        name: file.name.replace(/\.[^.]*$/, "") + ".jpg",
        data: await encode(blob),
        size: blob.size,
        preview,
      };
    }
  throw new Error("size");
}

async function prepare(file: File): Promise<Omit<Attached, "id">> {
  if (isPhoto(file)) return photo(file);
  if (!file.size || file.size > maxFile) throw new Error("size");
  return { name: file.name, data: await encode(file), size: file.size };
}

export function useAttachments() {
  const [files, setFiles] = useState<Attached[]>([]);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<AttachProblem>();
  async function attach(chosen: File[]) {
    if (!chosen.length || reading) return;
    setProblem(undefined);
    setReading(true);
    const next = [...files];
    try {
      for (const file of chosen) {
        if (next.length >= maxFiles) {
          setProblem("count");
          break;
        }
        try {
          const item = await prepare(file);
          const total = next.reduce((sum, { size }) => sum + size, item.size);
          if (total > maxTotal) setProblem("total");
          else next.push({ ...item, id: crypto.randomUUID() });
        } catch (error) {
          setProblem(
            error instanceof Error && error.message === "size"
              ? "size"
              : "read",
          );
        }
      }
      setFiles(next);
    } finally {
      setReading(false);
    }
  }
  return {
    files,
    reading,
    problem,
    attach,
    remove: (id: string) => {
      setProblem(undefined);
      setFiles((list) => list.filter((file) => file.id !== id));
    },
    replace: (list: Attached[]) => {
      setProblem(undefined);
      setFiles(list);
    },
    uploads: files.length
      ? files.map(({ name, data }) => ({ name, data }))
      : undefined,
  };
}
export type Attachments = ReturnType<typeof useAttachments>;
