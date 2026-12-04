import type { ReactElement } from "react";
import { Copy, ExternalLink, Eye, File, FolderOpen, Pencil, FileX } from "lucide-react";
import { osPlatform } from "../../app/platform";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { api } from "../../shared/api/client";
import { copyText } from "../../shared/lib/clipboard";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../shared/ui/context-menu";
import { openSidebarTab } from "./tabs";

type Props = {
  children: ReactElement;
  workspaceId: string;
  repo: string;
  path: string;
  deleted: boolean;
  onView: () => void;
  onReveal: (path: string) => void;
  onResolve?: () => void;
  keepFile?: boolean;
  onKeepDeletion?: () => void;
  onError: (message: string) => void;
};

export function ChangedFileMenu({
  children,
  workspaceId,
  repo,
  path,
  deleted,
  onView,
  onReveal,
  onResolve,
  keepFile,
  onKeepDeletion,
  onError,
}: Props) {
  const editor = useSettingsStore((s) => s.settings.defaultEditor);
  const name = path.split("/").at(-1) || path;
  const fail = (error: unknown) => onError(error instanceof Error ? error.message : String(error));
  const absolutePath =
    repo.replace(/[\\/]$/, "") + (osPlatform === "win" ? "\\" + path.replaceAll("/", "\\") : "/" + path);
  const copy = (text: string) => {
    void copyText(text).catch(fail);
  };
  const open = (preview = false) => {
    void openSidebarTab(
      workspaceId,
      "editor",
      path,
      name,
      false,
      false,
      preview ? { markdownPreview: true } : undefined,
    ).catch(fail);
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuItem onSelect={onView}>
          <Eye />
          View
        </ContextMenuItem>
        <ContextMenuItem disabled={deleted} onSelect={() => open()}>
          <File />
          Open file
        </ContextMenuItem>
        {!deleted && /\.mdx?$/i.test(path) && (
          <ContextMenuItem onSelect={() => open(true)}>
            <Eye />
            Open Markdown Preview
          </ContextMenuItem>
        )}
        {onResolve && (
          <ContextMenuItem onSelect={onResolve}>
            <Pencil />
            {keepFile ? "Keep file" : "Mark as resolved"}
          </ContextMenuItem>
        )}
        {onKeepDeletion && (
          <ContextMenuItem onSelect={onKeepDeletion}>
            <FileX />
            Keep deletion
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => copy(absolutePath)}>
          <Copy />
          Copy Path
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => copy(path)}>
          <Copy />
          Copy Relative Path
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={deleted}
          onSelect={() => void api("system/open-file", { repo, path, text: editor }).catch(fail)}
        >
          <ExternalLink />
          Open in external editor
        </ContextMenuItem>
        <ContextMenuItem
          disabled={deleted}
          onSelect={() => void api("fs/reveal", { workspaceId, path }).catch(fail)}
        >
          <FolderOpen />
          {osPlatform === "mac" ? "Reveal in Finder" : "Reveal in file manager"}
        </ContextMenuItem>
        <ContextMenuItem disabled={deleted} onSelect={() => onReveal(path)}>
          <FolderOpen />
          Open in File Explorer
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
