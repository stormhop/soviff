import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { removeProject, updateProject } from "../../../shared/api/workspaces";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "../../../shared/ui/dialog";
import { Input } from "../../../shared/ui/input";

export function projectGroups(projects: Project[]) {
  return new Map(
    projects.flatMap((p) =>
      p.projectGroupId ? [[p.projectGroupId, p.projectGroupName || p.displayName] as const] : [],
    ),
  );
}

export async function confirmProjectRemoval(project: Project) {
  if (await confirmAction({
    title: msg("Remove ") + project.displayName + "?",
    description: msg("Remove this project and its workspaces from Soviff."),
    confirmLabel: msg("Remove project"),
    destructive: true,
  })) {
    const route = useRouterStore.getState().route;
    const workspaceIds = new Set(useWorkspacesStore.getState().idsByProject[project.id] ?? []);
    const activeWorkspaceRemoved =
      (route.screen === "workspaces" && !!route.workspaceId && workspaceIds.has(route.workspaceId)) ||
      (route.screen === "settings" && route.settingsSection === `repo-${project.id}`) ||
      useWorkspaceStore.getState().activeRepo === project.path;
    await removeProject(project.id);
    if (activeWorkspaceRemoved) {
      useWorkspaceStore.getState().setActiveRepo("");
      useThreadsStore.getState().setActiveThreadId("");
      useRouterStore.getState().navigate({ screen: "welcome" });
    }
  }
}

export function ProjectGroupDialog({ project, close }: { project: Project; close: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Dialog open onOpenChange={(open) => {
      if (!open && !busy) close();
    }}>
      <DialogContent size="form" aria-describedby={undefined}>
        <DialogTitle>{msg("New project group")}</DialogTitle>
        <form className="grid gap-3" onSubmit={async (event) => {
          event.preventDefault();
          if (!name.trim() || busy) return;
          setBusy(true);
          setError("");
          try {
            await updateProject(project.id, { projectGroupId: crypto.randomUUID(), projectGroupName: name.trim() });
            close();
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}>
          <Input autoFocus aria-label={msg("Group name")} value={name} onChange={(event) => setName(event.target.value)} maxLength={200} required />
          {error && <p role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>{msg("Cancel")}</Button>
            <Button type="submit" disabled={busy || !name.trim()}>{msg("Create group")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
