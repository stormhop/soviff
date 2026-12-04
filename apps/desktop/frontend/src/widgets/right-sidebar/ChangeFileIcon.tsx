import {
  Braces,
  File,
  FileCode,
  FileCog,
  FileImage,
  FileJson,
  FileLock,
  FileTerminal,
  FileText,
} from "lucide-react";

function fileIcon(path: string) {
  const name = path.split("/").at(-1)?.toLowerCase() || "";
  if (name.startsWith(".env") || name.endsWith(".lock")) return FileLock;
  if (name.startsWith("dockerfile")) return FileCog;
  if (name.startsWith("makefile")) return FileTerminal;
  const ext = name.split(".").at(-1);
  switch (ext) {
    case "json":
    case "jsonl":
      return FileJson;
    case "md":
    case "mdx":
    case "txt":
    case "rst":
      return FileText;
    case "svg":
    case "png":
    case "jpg":
    case "webp":
    case "jpeg":
    case "gif":
      return FileImage;
    case "yaml":
    case "yml":
    case "toml":
    case "ini":
      return FileCog;
    case "sh":
    case "bash":
    case "zsh":
      return FileTerminal;
    case "css":
    case "scss":
      return Braces;
    case "ts":
    case "tsx":
    case "js":
    case "jsx":
    case "py":
    case "go":
    case "rs":
    case "java":
    case "c":
    case "cpp":
    case "h":
    case "html":
    case "swift":
    case "rb":
      return FileCode;
    default:
      return File;
  }
}

export function ChangeFileIcon({ path, status }: { path: string; status?: string }) {
  const Icon = fileIcon(path);
  return <Icon className="scm-file-icon" data-s={status} aria-hidden="true" />;
}
