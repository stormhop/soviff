import {
  Braces,
  Database,
  File,
  FileCode,
  FileCog,
  FileImage,
  FileJson,
  FileLock,
  FileTerminal,
  FileText,
  FileType,
  CodeXml,
  GitBranch,
} from "lucide-react";

function fileIcon(path: string, tree?: boolean) {
  const name = path.split("/").at(-1)?.toLowerCase() || "";
  if (name === ".gitignore" || name === ".gitattributes") return GitBranch;
  if (name.startsWith(".env") || name.endsWith(".lock")) return FileLock;
  if (name.startsWith("dockerfile")) return FileCog;
  if (name.startsWith("makefile")) return FileTerminal;
  const ext = name.split(".").at(-1);
  switch (ext) {
    case "sql":
      return tree ? Database : File;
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
      return tree ? FileType : Braces;
    case "ts":
    case "tsx":
    case "jsx":
      return tree ? FileCode : CodeXml;
    case "js":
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

export function ChangeFileIcon({ path, status, tree }: { path: string; status?: string; tree?: boolean }) {
  const Icon = fileIcon(path, tree);
  const ext = path.split(".").at(-1)?.toLowerCase();
  if (!tree && (ext === "ts" || ext === "js"))
    return (
      <span className="scm-file-type" data-ext={ext} aria-hidden="true">
        {ext.toUpperCase()}
      </span>
    );
  return <Icon className="scm-file-icon" data-s={status} data-ext={ext} aria-hidden="true" />;
}
