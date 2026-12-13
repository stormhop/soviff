import { msg } from "../../shared/i18n/use-translate";
import type { ReactElement } from "react";
import { Copy, ExternalLink, Eye, File, FolderOpen, Pencil, FileX, Trash2, Undo2 } from "lucide-react";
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
  untracked?: boolean;
  onView: () => void;
  onReveal: (path: string) => void;
  onDiscard?: () => void;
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
  untracked,
  onView,
  onReveal,
  onDiscard,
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
      <ContextMenuContent density="compact" className="scm-menu w-52">
        <ContextMenuItem onSelect={onView}>
          <Eye />{msg("View")}</ContextMenuItem>
        <ContextMenuItem disabled={deleted} onSelect={() => open()}>
          <File />{msg("Open file")}</ContextMenuItem>
        {!deleted && /\.mdx?$/i.test(path) && (
          <ContextMenuItem onSelect={() => open(true)}>
            <Eye />{msg("Open Markdown Preview")}</ContextMenuItem>
        )}
        {onResolve && (
          <ContextMenuItem onSelect={onResolve}>
            <Pencil />
            {keepFile ? msg("Keep file") : msg("Mark as resolved")}
          </ContextMenuItem>
        )}
        {onKeepDeletion && (
          <ContextMenuItem onSelect={onKeepDeletion}>
            <FileX />{msg("Keep deletion")}</ContextMenuItem>
        )}
        {onDiscard && (
          <ContextMenuItem variant="destructive" onSelect={onDiscard}>
            {untracked ? <Trash2 /> : <Undo2 />}
            {untracked ? msg("Delete untracked file") : deleted ? msg("Restore file") : msg("Discard changes")}
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => copy(absolutePath)}>
          <Copy />{msg("Copy Path")}</ContextMenuItem>
        <ContextMenuItem onSelect={() => copy(path)}>
          <Copy />{msg("Copy Relative Path")}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          disabled={deleted}
          onSelect={() => void api("system/open-file", { repo, path, text: editor }).catch(fail)}
        >
          <ExternalLink />{msg("Open in external editor")}</ContextMenuItem>
        <ContextMenuItem
          disabled={deleted}
          onSelect={() => void api("fs/reveal", { workspaceId, path }).catch(fail)}
        >
          <FolderOpen />
          {osPlatform === "mac" ? msg("Reveal in Finder") : msg("Reveal in file manager")}
        </ContextMenuItem>
        <ContextMenuItem disabled={deleted} onSelect={() => onReveal(path)}>
          <FolderOpen />{msg("Open in File Explorer")}</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
