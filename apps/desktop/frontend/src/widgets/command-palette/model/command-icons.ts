import type { IconName } from "../../../shared/ui/Icon";

const exact: Record<string, IconName> = {
  "tab-create": "plus",
  "tab-close": "x",
  "tab-reopen": "undo",
  "tab-close-editors": "x",
  "tab-split": "panelRight",
  "panel-e": "folder",
  "panel-g": "branch",
  "delete-worktree": "trash",
  "toggle-agent-dashboard": "gauge",
  "toggle-workspace-board": "grid",
  "open-project": "folder",
  "workspace-terminal": "terminal",
  "workspace-markdown": "doc",
  "workspace-split-down": "grid",
  "workspace-changes": "diff",
  "add-quick-command": "terminal",
  "toggle-sidebar": "panelLeft",
  "toggle-dock": "panelRight",
  "toggle-scratchpad": "doc",
  "toggle-theme": "moon",
  "open-settings": "settings",
  "search-settings": "settings",
  "previous-workspace": "arrowUp",
  "next-workspace": "chevDown",
  "jump-palette": "search",
  "quick-open": "file",
  "new-thread": "message",
  "open-review": "diff",
  "open-commit": "commit",
};

export function commandIcon(id: string, icon?: IconName): IconName | undefined {
  if (icon) return icon;
  if (exact[id]) return exact[id];
  if (id.startsWith("tab-focus-")) return "grid";
  if (id.startsWith("tab-")) return "layers";
  return undefined;
}
