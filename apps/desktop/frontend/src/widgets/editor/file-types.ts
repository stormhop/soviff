const imageMimeByExt: Record<string, string> = {
  png: "image/png",
  apng: "image/apng",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  bmp: "image/bmp",
  avif: "image/avif",
};

const mediaMimeByExt: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  flac: "audio/flac",
  opus: "audio/ogg",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

export function fileExtension(path: string): string {
  const base = path.split(/[/\\]/).pop() || "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function fileName(path: string): string {
  return path.split(/[/\\]/).pop() || path;
}

export function isMarkdownExt(ext: string): boolean {
  return ext === "md" || ext === "markdown" || ext === "mdx";
}

export function isMermaidExt(ext: string): boolean {
  return ext === "mmd" || ext === "mermaid";
}

export function isCsvExt(ext: string): boolean {
  return ext === "csv" || ext === "tsv";
}

export function isNotebookExt(ext: string): boolean {
  return ext === "ipynb";
}

export function isPdfExt(ext: string): boolean {
  return ext === "pdf";
}

export function isSvgExt(ext: string): boolean {
  return ext === "svg";
}

export function isImageExt(ext: string): boolean {
  return Object.hasOwn(imageMimeByExt, ext);
}

export function isMediaExt(ext: string): boolean {
  return Object.hasOwn(mediaMimeByExt, ext);
}

export function isPreviewableExt(ext: string): boolean {
  return (
    isMarkdownExt(ext) ||
    isMermaidExt(ext) ||
    isCsvExt(ext) ||
    isNotebookExt(ext) ||
    isPdfExt(ext) ||
    isImageExt(ext) ||
    isMediaExt(ext)
  );
}

export function mimeTypeForFile(path: string, reported?: string): string {
  if (reported) return reported;
  const ext = fileExtension(path);
  if (ext === "pdf") return "application/pdf";
  return imageMimeByExt[ext] || mediaMimeByExt[ext] || "";
}

export function isImageMime(mime?: string): boolean {
  return !!mime && mime.toLowerCase().startsWith("image/");
}

export function isPdfMime(mime?: string): boolean {
  return mime?.toLowerCase() === "application/pdf";
}

export function isMediaMime(mime?: string): boolean {
  const lower = mime?.toLowerCase() ?? "";
  return lower.startsWith("audio/") || lower.startsWith("video/");
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function rawFileUrl(workspaceId: string, path: string, mtime?: string): string {
  const params = new URLSearchParams({ workspaceId, path });
  if (mtime) params.set("v", mtime);
  return `/api/fs/raw?${params.toString()}`;
}
