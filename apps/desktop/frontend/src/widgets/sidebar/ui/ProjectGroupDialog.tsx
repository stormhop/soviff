import { msg } from "../../../shared/i18n/use-translate";
import { useMemo, useState } from "react";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { useRouterStore } from "../../../shared/router/hash-router";
import { removeProject } from "../../../shared/api/workspaces";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { projectSpaceId, useSpaces } from "../../../entities/space/model/spaces";
import { groupMembers, saveGroup, type ProjectGroup } from "../model/project-groups";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "../../../shared/ui/dialog";
import { Input } from "../../../shared/ui/input";
import { SelectField } from "../../../shared/ui/select";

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

export function ProjectGroupDialog({ group, project, spaceId: fixedSpace, close }: {
  group?: ProjectGroup;
  project?: Project;
  spaceId?: string;
  close: () => void;
}) {
  const projects = useProjectsStore((s) => s.byId);
  const order = useProjectsStore((s) => s.ids);
  const spaces = useSpaces();
  const [name, setName] = useState(group?.name ?? "");
  const [members, setMembers] = useState<ReadonlySet<string>>(() =>
    new Set(group ? groupMembers(group.id).map((item) => item.id) : project ? [project.id] : []));
  const [initial] = useState(members);
  const choices = useMemo(() => [
    ...spaces.map((space) => ({ value: space.id, label: space.name })),
    { value: "", label: msg("Without a space") },
  ].filter((choice) => order.some((id) => {
    const item = projects[id];
    return item && !item.hiddenAt && projectSpaceId(item, spaces) === choice.value;
  })), [spaces, order, projects]);
  const [picked, setPicked] = useState<string>();
  const spaceId = fixedSpace ?? picked ?? choices[0]?.value ?? "";
  const listed = order.filter((id) => {
    const item = projects[id];
    return item && !item.hiddenAt && (initial.has(id) || projectSpaceId(item, spaces) === spaceId);
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = !!name.trim() && members.size > 0;
  return (
    <Dialog open onOpenChange={(open) => {
      if (!open && !busy) close();
    }}>
      <DialogContent size="form" aria-describedby={undefined}>
        <DialogTitle>{group ? msg("Edit project group") : msg("New project group")}</DialogTitle>
        <form className="grid gap-3" onSubmit={async (event) => {
          event.preventDefault();
          if (!ready || busy) return;
          setBusy(true);
          setError("");
          try {
            await saveGroup({ id: group?.id ?? crypto.randomUUID(), name: name.trim() }, members);
            close();
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        }}>
          <Input autoFocus aria-label={msg("Group name")} placeholder={msg("Group name")} value={name} onChange={(event) => setName(event.target.value)} maxLength={200} required />
          {fixedSpace === undefined && choices.length > 1 && (
            <SelectField
              aria-label={msg("Space")}
              value={spaceId}
              onValueChange={(value) => {
                setPicked(value);
                setMembers(new Set());
              }}
              options={choices}
            />
          )}
          <div
            role="group"
            aria-label={msg("Projects in the group")}
            className="scrollbar-sleek grid max-h-[min(18rem,40dvh)] overflow-y-auto rounded-md border border-border p-1"
          >
            {listed.map((id) => {
              const item = projects[id];
              if (!item) return null;
              const other = item.projectGroupId && item.projectGroupId !== group?.id && !members.has(id)
                ? item.projectGroupName : "";
              return (
                <label key={id} className="flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-ui hover:bg-accent">
                  <Checkbox
                    aria-label={item.displayName}
                    checked={members.has(id)}
                    onCheckedChange={(checked) => setMembers((previous) => {
                      const next = new Set(previous);
                      if (checked) next.add(id);
                      else next.delete(id);
                      return next;
                    })}
                  />
                  <ProjectBadge project={item} sidebar className="ws-project-badge" />
                  <span className="min-w-0 flex-1 truncate">{item.displayName}</span>
                  {other && <span className="max-w-32 truncate text-xs text-muted-foreground">{other}</span>}
                </label>
              );
            })}
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>{msg("Cancel")}</Button>
            <Button type="submit" disabled={busy || !ready}>{group ? msg("Save") : msg("Create group")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
