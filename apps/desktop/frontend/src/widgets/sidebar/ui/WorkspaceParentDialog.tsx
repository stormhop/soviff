import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { api } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "../../../shared/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../shared/ui/select";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";

export function eligibleParents(workspace: Workspace, catalog: Record<string, Workspace>) {
  if (workspace.isMain || workspace.isArchived) return [];
  return Object.values(catalog).filter((candidate) => {
    if (candidate.isArchived || candidate.projectId !== workspace.projectId) return false;
    const seen = new Set([workspace.id]);
    for (let ancestor = candidate; ancestor; ancestor = catalog[ancestor.parentId ?? ""]) {
      if (seen.has(ancestor.id)) return false;
      seen.add(ancestor.id);
    }
    return true;
  }).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export function WorkspaceParentDialog({ workspace, close }: { workspace: Workspace; close: () => void }) {
  const catalog = useWorkspacesStore((s) => s.byId);
  const parents = eligibleParents(workspace, catalog);
  const [parentId, setParent] = useState(workspace.parentId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog open onOpenChange={(open) => {
      if (!open && !busy) close();
    }}>
      <DialogContent size="form" aria-describedby={undefined}>
        <DialogTitle>{workspace.parentId ? msg("Change parent workspace") : msg("Set parent workspace")}</DialogTitle>
        <form className="grid gap-3" onSubmit={async (event) => {
          event.preventDefault();
          if (!parents.some((p) => p.id === parentId) || busy) return;
          setBusy(true);
          setError("");
          try {
            await api("workspace/set-parent", { id: workspace.id, parentId });
            close();
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}>
          <Select value={parentId} onValueChange={setParent} disabled={busy || parents.length === 0}>
            <SelectTrigger aria-label={msg("Parent workspace")}><SelectValue placeholder={msg("Choose a workspace")} /></SelectTrigger>
            <SelectContent>
              {parents.map((p) => <SelectItem key={p.id} value={p.id}>{p.displayName}</SelectItem>)}
            </SelectContent>
          </Select>
          {error && <p role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>{msg("Cancel")}</Button>
            <Button type="submit" disabled={busy || !parents.some((p) => p.id === parentId) || parentId === workspace.parentId}>{msg("Save parent")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
