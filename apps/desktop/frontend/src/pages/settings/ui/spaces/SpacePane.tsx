import { useState } from "react";
import { ArrowDown, ArrowUp, FolderOpen, Globe, Plus, TriangleAlert } from "lucide-react";
import { modes } from "../../../../entities/harness/model/permission-modes";
import { useProjectsStore } from "../../../../entities/project/model/projects-store";
import { ProjectBadge } from "../../../../entities/project/ui/ProjectBadge";
import type { Space } from "../../../../entities/session/model/generated";
import { useSettingsStore } from "../../../../entities/settings/model/settings-store";
import { changeSpace, projectSpaceId, saveSpaces, selectSpace, spaceName, useSpaces } from "../../../../entities/space/model/spaces";
import { SpaceLook } from "../../../../entities/space/ui/SpaceLook";
import { useConnections } from "../../../../features/spaces/connections";
import { hostService, useProjectHosts } from "../../../../features/spaces/project-hosts";
import { openSpaceDialog } from "../../../../features/spaces/space-dialogs";
import { reportError } from "../../../../shared/api/activity";
import { useProvidersQuery } from "../../../../shared/api/query-client";
import { msg } from "../../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../../shared/router/hash-router";
import { Button } from "../../../../shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../../shared/ui/dropdown-menu";
import { Input } from "../../../../shared/ui/input";
import { showAdmission } from "../../../onboarding/admission";
import { SettingRow } from "../SettingRow";
import { SettingsGroup } from "../SettingsGroup";
import { SpaceServices } from "./SpaceServices";

function SpaceTitle({ space }: { space: Space }) {
  const spaces = useSpaces();
  const [draft, setDraft] = useState(spaceName(space));
  const [error, setError] = useState("");
  const index = spaces.findIndex((item) => item.id === space.id);
  const change = (patch: Partial<Space>) => void changeSpace(space.id, () => patch).catch(reportError);
  function rename() {
    const name = draft.trim();
    if (name === spaceName(space)) return setError("");
    if (!name) return setError(msg("Enter a name for the space"));
    if (spaces.some((item) => item.id !== space.id && spaceName(item).toLowerCase() === name.toLowerCase())) return setError(msg("Space names must be different"));
    setError("");
    void changeSpace(space.id, () => ({ name })).catch((failure) => setError(failure instanceof Error ? msg(failure.message) : String(failure)));
  }
  function move(offset: number) {
    const other = spaces[index + offset].id;
    void saveSpaces((current) => {
      const next = [...current];
      const from = next.findIndex((item) => item.id === space.id);
      const to = next.findIndex((item) => item.id === other);
      if (from >= 0 && to >= 0) [next[from], next[to]] = [next[to], next[from]];
      return next;
    }).catch(reportError);
  }
  return (
    <div className="grid gap-1.5">
      <h1 className="sr-only">{spaceName(space)}</h1>
      <div className="flex items-center gap-2">
        <SpaceLook space={space} name={spaceName(space)} change={change} />
        <Input
          aria-label={msg("Space name")}
          aria-invalid={!!error}
          className="max-w-72 font-semibold"
          value={draft}
          maxLength={60}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={rename}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur(); }}
        />
        {spaces.length > 1 && (
          <span className="ml-auto flex">
            <Button variant="ghost" size="icon-xs" disabled={!index} aria-label={msg("Move {{space}} up", { space: spaceName(space) })} onClick={() => move(-1)}><ArrowUp /></Button>
            <Button variant="ghost" size="icon-xs" disabled={index === spaces.length - 1} aria-label={msg("Move {{space}} down", { space: spaceName(space) })} onClick={() => move(1)}><ArrowDown /></Button>
          </span>
        )}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

function SpaceProjects({ space }: { space: Space }) {
  const spaces = useSpaces();
  const projects = useProjectsStore((s) => s.byId);
  const order = useProjectsStore((s) => s.ids);
  const hosts = useProjectHosts(space.id).data;
  const { of } = useConnections();
  const own = order.map((id) => projects[id]).filter((project) => project && !project.hiddenAt && projectSpaceId(project, spaces) === space.id);
  const reaches = (item: Space, host: string) => (["GitHub", "GitLab"] as const).some((service) => of(item, service)?.host === host);
  const add = (mode: "existing" | "clone") => {
    selectSpace(space.id);
    useRouterStore.getState().goBack({ screen: "workspaces" });
    showAdmission(mode);
  };
  return (
    <SettingsGroup
      title={msg("Projects · {{count}}", { count: own.length })}
      description={msg("A project belongs to one space and uses its connections.")}
      action={
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="sm" variant="outline"><Plus />{msg("Add project")}</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => add("existing")}><FolderOpen />{msg("Browse folder…")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => add("clone")}><Globe />{msg("Clone from URL…")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <ul className="divide-y divide-border" aria-label={msg("Projects")}>
        {own.map((project) => {
          const host = hosts?.[project.id];
          const missing = !!host && !reaches(space, host);
          const better = missing ? spaces.find((item) => item.id !== space.id && reaches(item, host)) : undefined;
          return (
            <li key={project.id} className="flex min-h-10 items-center gap-2.5 py-1.5 text-xs">
              <ProjectBadge project={project} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{project.displayName}</span>
                {missing && (
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <TriangleAlert className="size-3 shrink-0 text-status-warning" />
                    <span className="truncate">{msg("{{host}} is not connected in this space", { host })}</span>
                  </span>
                )}
              </span>
              {!missing ? host && <span className="text-muted-foreground">{host}</span> : better ? (
                <Button size="sm" variant="outline" onClick={() => openSpaceDialog({ kind: "move", projectIds: [project.id], spaceId: better.id })}>
                  <span className="max-w-48 truncate">{msg("Move to “{{space}}”", { space: spaceName(better) })}</span>
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => openSpaceDialog({ kind: "connect", spaceId: space.id, service: hostService(host) })}>{msg("Connect")}</Button>
              )}
            </li>
          );
        })}
        {!own.length && <li className="py-4 text-center text-xs text-muted-foreground">{msg("No projects in this space yet")}</li>}
      </ul>
    </SettingsGroup>
  );
}

export function SpacePane({ space }: { space: Space }) {
  const spaces = useSpaces();
  const { data: providers = [] } = useProvidersQuery();
  const disabled = useSettingsStore((s) => s.settings.disabledAgents);
  const occupied = useProjectsStore((s) => s.ids.some((id) => s.byId[id] && !s.byId[id].hiddenAt && projectSpaceId(s.byId[id], spaces) === space.id));
  const inherit = ["", "As in settings"];
  const agents = providers.filter((agent) => agent.id === space.provider || (agent.ready && !disabled.includes(agent.id))).map((agent) => [agent.id, agent.name]);
  if (space.provider && !agents.some(([id]) => id === space.provider)) agents.push([space.provider, space.provider]);
  const save = (patch: Partial<Space>) => changeSpace(space.id, () => patch);
  return (
    <div className="grid gap-7">
      <SpaceTitle key={space.id} space={space} />
      <SettingsGroup title={msg("Connections")} description={msg("Used by every project of the space: in Jira, GitLab and GitHub, in reviews and in agent chats.")}>
        <SpaceServices space={space} />
      </SettingsGroup>
      <SpaceProjects space={space} />
      <SettingsGroup title={msg("New chats and notifications")} description={msg("“As in settings” uses the application settings.")}>
        <SettingRow name="Agent" detail={msg("Suggested in new chats of the space.")} value={space.provider ?? ""} options={[inherit, ...agents]} onSave={(provider) => save({ provider })} />
        <SettingRow name="Agent permissions" detail={msg("Mode for new chats of the space.")} anchor="space-permissions" value={space.permissionMode ?? ""} resetValue={space.permissionMode ?? ""} options={[inherit, ...modes.map(([id, label]) => [id, label])]} onSave={(permissionMode) => save({ permissionMode })} />
        <SettingRow name="Notifications" detail={msg("System notifications from this space.")} value={space.notifications ?? ""} options={[inherit, ["attention", "Only when an agent needs you"], ["off", "Off"]]} onSave={(notifications) => save({ notifications })} />
      </SettingsGroup>
      <SettingsGroup title={msg("Delete space")}>
        <div className="flex items-center justify-between gap-4 py-2.5 text-xs">
          <span className="text-muted-foreground">
            {spaces.length < 2
              ? msg("Soviff needs at least one space.")
              : occupied
                ? msg("Move the projects to another space first. Files and chats stay in place.")
                : msg("Accounts stay available for other spaces.")}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="shrink-0 text-destructive"
            disabled={occupied || spaces.length < 2}
            onClick={() => {
              const next = spaces.filter((item) => item.id !== space.id);
              void saveSpaces((current) => current.filter((item) => item.id !== space.id)).then(
                () => useRouterStore.getState().navigate({ screen: "settings", settingsSection: `space-${next[0].id}` }, { replace: true }),
                reportError,
              );
            }}
          >
            {msg("Delete space")}
          </Button>
        </div>
      </SettingsGroup>
    </div>
  );
}
