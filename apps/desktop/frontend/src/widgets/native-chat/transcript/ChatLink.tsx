import { msg } from "../../../shared/i18n/use-translate";
import { ExternalLink, FileCode2 } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { formatKeys, osPlatform } from "../../../app/platform";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { api } from "../../../shared/api/client";
import { activateLink, webActions, LinkActionsMenu, type LinkMenu, type Action } from "../../../shared/ui/LinkActionsMenu";
import { openSidebarTab } from "../../right-sidebar/tabs";

const htmlFile = /\.html?$/i;

export function fileTarget(raw: string, root: string) {
  let path = raw.replace(/^file:\/\//i, "");
  const suffix = path.search(/[?#]/);
  if (suffix >= 0 && htmlFile.test(path.slice(0, suffix))) {
    path = path.slice(0, suffix) + (path.match(/#L\d+(?:-L?\d+)?$/)?.[0] || "");
  }
  try { path = decodeURIComponent(path); } catch {}
  const match = /(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?::\d+)?)$/.exec(path);
  if (match) path = path.slice(0, match.index);
  if (!path.startsWith("/") && root) path = root + "/" + path;
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === ".." && parts.length && parts.at(-1) !== "..") parts.pop();
    else if (part && part !== "." && !(part === ".." && path.startsWith("/"))) parts.push(part);
  }
  return { path: (path.startsWith("/") ? "/" : "") + parts.join("/"), line: Number(match?.[1] || match?.[2]) || undefined };
}

function linkActions(href: string, file: boolean, source: HTMLElement) {
  const store = useThreadsStore.getState();
  const id = source.closest<HTMLElement>("[data-chat-thread]")?.dataset.chatThread;
  const thread = store.threadsById[id || store.activeThreadId];
  const ws = thread?.workspaceId;
  const shortcut = formatKeys(["mod"]);
  const alternate = formatKeys(["shift", "mod"]);
  if (file) {
    const root = thread?.workspacePath || thread?.worktree || thread?.repo || useWorkspaceStore.getState().activeRepo || "";
    const { path, line } = fileTarget(href, root);
    const item = source.closest<HTMLElement>("[data-chat-link-item]")?.dataset.chatLinkItem
      || source.closest<HTMLElement>("[data-native-chat-message-id]")?.dataset.nativeChatMessageId;
    async function openFile() {
      if (!ws) throw new Error(msg("Chat workspace unavailable"));
      const origin = { threadId: thread.id, id: item, text: href };
      const target = await api<{path: string; directory: boolean; relative?: string}>("fs/link-target", {workspaceId: ws, ...origin});
      if (target.directory) return open("finder");
      const owner = Object.values(useWorkspacesStore.getState().byId)
        .filter(w => !w.isArchived && !w.isSleeping && target.path.startsWith(w.path + "/"))
        .sort((a,b) => b.path.length - a.path.length)[0];
      const relative = target.relative || (owner && target.path.slice(owner.path.length + 1));
      const dest = relative || target.path;
      const label = dest.split("/").at(-1) || dest;
      return openSidebarTab(target.relative ? ws : owner?.id || ws, "editor", dest, label, false, false, {
        line, markdownPreview: /\.(md|markdown|mdx)$/i.test(dest),
        linkedFile: relative ? undefined : origin,
      });
    }
    const open = (text: string) => api("system/open-file", { repo: root, path: href, text });
    const reveal: Action = {
      label: osPlatform === "mac" ? msg("Reveal in Finder") : msg("Reveal in file manager"),
      icon: ExternalLink,
      run: () => open("finder"),
    };
    const actions: Action[] = htmlFile.test(path) && !href.endsWith("/") ? [
      { label: msg("System browser"), shortcut, icon: ExternalLink, run: () => open("browser") },
      { label: msg("Open in editor"), shortcut: alternate, icon: FileCode2, run: openFile },
      reveal,
    ] : [
      { label: msg("Open file"), shortcut, run: openFile },
      { label: msg("Open with default app"), shortcut: alternate, run: () => open("system") },
      reveal,
    ];
    return { destination: path, actions };
  }
  return webActions(href);
}
export function ChatLink({ href, file = false, children, preview, itemId }: {
  href: string;
  itemId?: string;
  file?: boolean;
  children: ReactNode;
  preview?: { label: string; className: string; open: () => void };
}) {
  const [menu, setMenu] = useState<LinkMenu | null>(null);
  function activate(event: MouseEvent<HTMLElement>) {
    const source = event.currentTarget;
    event.preventDefault();
    if (preview && event.type === "click" && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.stopPropagation();
      preview.open();
      return;
    }
    activateLink(event.nativeEvent, source, linkActions(href, file, source), setMenu);
  }
  const props = { onClick: activate, onAuxClick: (event: MouseEvent<HTMLElement>) => { if (event.button === 1) activate(event); }, onContextMenu: activate, "aria-haspopup": "menu" as const, "aria-expanded": !!menu };
  return <>
    {preview ? <button type="button" {...props} aria-haspopup="dialog" className={preview.className} aria-label={preview.label} data-chat-image>{children}</button>
      : file ? <button type="button" className="md-link" data-chat-link-item={itemId || undefined} {...props}>{children}</button>
      : <a href={href} target="_blank" rel="noopener noreferrer" {...props}>{children}</a>}
    {menu && <LinkActionsMenu menu={menu} file={file} close={() => setMenu(null)} />}
  </>;
}
