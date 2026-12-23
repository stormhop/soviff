import { useState } from "react";
import { ChevronRight, X } from "lucide-react";
import type { FoundWorktree, Project } from "../../../entities/workspace/model/generated-workspace";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { hideFoundWorktrees } from "../../../shared/api/workspaces";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import { showWorktrees } from "../model/worktree-visibility";

function split(path: string) {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return { folder: path.slice(0, at) || "/", name: path.slice(at + 1) };
}

export function FoundWorktrees({
  project,
  worktrees,
  expanded,
  toggle,
  open,
}: {
  project: Project;
  worktrees: FoundWorktree[];
  expanded: boolean;
  toggle: () => void;
  open: (workspaceId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const toast = (text: string) => useWorkspaceStore.getState().setToast(text);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  const hide = () => run(() => hideFoundWorktrees(project.id));
  const show = (paths: string[]) =>
    run(async () => {
      const added = await showWorktrees(project.id, paths);
      if (added.length === 1) open(added[0].id);
      else toast(msg("Worktrees added"));
    });
  const folders = new Map<string, FoundWorktree[]>();
  for (const worktree of worktrees) {
    const { folder } = split(worktree.path);
    folders.set(folder, [...(folders.get(folder) ?? []), worktree]);
  }
  return (
    <section className="ws-found" aria-busy={busy} aria-label={msg("Found worktrees in {{project}}", { project: project.displayName })}>
      <div className="ws-found-heading">
        <button type="button" className="ws-found-toggle" aria-expanded={expanded} onClick={toggle}>
          <span className="truncate">
            {msg("{{count}} found worktrees hidden", {
              count: worktrees.length,
              defaultValue_one: "{{count}} found worktree hidden",
            })}
          </span>
          <ChevronRight size={12} aria-hidden="true" />
        </button>
        <Hint label={msg("Keep hidden")}>
          <Button size="icon-xs" variant="ghost-muted" disabled={busy} aria-label={msg("Keep found worktrees hidden")} onClick={() => void hide()}>
            <X />
          </Button>
        </Hint>
      </div>
      {expanded && (
        <div className="ws-found-body">
          {[...folders].map(([folder, entries]) => (
            <div key={folder}>
              <div className="ws-found-folder">{folder}</div>
              <ul>
                {entries.map((worktree) => {
                  const { name } = split(worktree.path);
                  return (
                    <li key={worktree.path}>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={msg("Show and open {{name}}", { name })}
                        onClick={() => void show([worktree.path])}
                      >
                        <span className="truncate">{name}</span>
                        {worktree.branch && worktree.branch !== name && <small className="truncate">{worktree.branch}</small>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <p>{msg("You can change this later in the project menu.")}</p>
          <div className="ws-found-actions">
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void show(worktrees.map((entry) => entry.path))}>
              {worktrees.length > 1 ? msg("Show all") : msg("Show")}
            </Button>
            <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void hide()}>
              {msg("Keep hidden")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
