import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import type { Space } from "../../entities/session/model/generated";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { projectSpaceId, saveSpaces } from "../../entities/space/model/spaces";
import { SpaceIcon, spaceIcons } from "../../entities/space/ui/SpaceIcon";
import { statusColors } from "../../entities/workspace/ui/WorkspaceStatusIcon";
import { updateProject } from "../../shared/api/workspaces";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "../../shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { Input } from "../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { SpaceDefaults } from "./SpaceDefaults";
import { closeSpacesDialog, useSpacesDialog, type SpacesDialogRequest } from "./spaces-dialog";

const iconLabels: Record<string, () => string> = {
  layers: () => msg("Layers"),
  briefcase: () => msg("Briefcase"),
  study: () => msg("Graduation cap"),
  home: () => msg("House"),
  code: () => msg("Code"),
  rocket: () => msg("Rocket"),
  book: () => msg("Book"),
  flask: () => msg("Flask"),
  globe: () => msg("Globe"),
  game: () => msg("Gamepad"),
  heart: () => msg("Heart"),
  star: () => msg("Star"),
};
const colorLabels: Record<string, () => string> = {
  neutral: () => msg("Neutral"),
  amber: () => msg("Amber"),
  green: () => msg("Green"),
  sand: () => msg("Sand"),
  blue: () => msg("Blue"),
  violet: () => msg("Violet"),
  rose: () => msg("Rose"),
};
const newColors = ["blue", "green", "violet", "amber", "rose", "sand"];
const newIcons = ["briefcase", "study", "home", "code", "rocket", "star"];

function newSpace(count: number): Space {
  return {
    id: crypto.randomUUID(),
    name: "",
    color: newColors[count % newColors.length],
    icon: newIcons[count % newIcons.length],
  };
}

const option =
  "grid size-7 place-items-center rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-ring";

function SpaceLook({ space, name, change }: { space: Space; name: string; change: (patch: Partial<Space>) => void }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="icon-sm" aria-label={msg("Icon and color of {{space}}", { space: name })}>
          <SpaceIcon space={space} className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" tone="menu" className="p-2" aria-label={msg("Icon and color of {{space}}", { space: name })}>
        <div className="grid grid-cols-6 gap-1" role="group" aria-label={msg("Icon")}>
          {Object.keys(spaceIcons).map((icon) => (
            <button
              key={icon}
              type="button"
              className={option}
              aria-label={iconLabels[icon]()}
              aria-pressed={space.icon === icon}
              onClick={() => change({ icon })}
            >
              <SpaceIcon space={{ icon, color: space.color }} className="size-4" />
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-1 border-t border-border pt-2" role="group" aria-label={msg("Color")}>
          {Object.entries(statusColors).map(([color, value]) => (
            <button
              key={color}
              type="button"
              className={option + " size-6"}
              aria-label={colorLabels[color]()}
              aria-pressed={space.color === color}
              onClick={() => change({ color })}
            >
              <span className="size-3 rounded-full" style={{ background: value }} />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SpacesForm({ request }: { request: SpacesDialogRequest }) {
  const projects = useProjectsStore((s) => s.byId);
  const order = useProjectsStore((s) => s.ids);
  const [draft, setDraft] = useState(() => {
    const saved = useSettingsStore.getState().settings.spaces;
    const added = request.create || !saved.length ? newSpace(saved.length) : undefined;
    const assigned: Record<string, string> = {};
    if (added) for (const id of request.projectIds ?? []) assigned[id] = added.id;
    return { spaces: added ? [...saved, added] : saved, assigned, focus: added?.id };
  });
  const [expanded, setExpanded] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { spaces, assigned } = draft;
  const listed = order.map((id) => projects[id]).filter((project) => project && !project.hiddenAt);
  const spaceOf = (id: string) => projectSpaceId({ spaceId: assigned[id] ?? projects[id]?.spaceId }, spaces);
  const setSpaces = (next: Space[]) => setDraft((value) => ({ ...value, spaces: next }));
  const change = (id: string, patch: Partial<Space>) =>
    setSpaces(spaces.map((space) => space.id === id ? { ...space, ...patch } : space));

  function move(index: number, offset: number) {
    const next = [...spaces];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setSpaces(next);
  }

  function add() {
    const space = newSpace(spaces.length);
    setDraft((value) => ({ ...value, spaces: [...value.spaces, space], focus: space.id }));
  }

  async function save() {
    const cleaned = spaces.map((space) => ({ ...space, name: space.name.trim() }));
    if (cleaned.some((space) => !space.name)) return setError(msg("Name every space"));
    if (new Set(cleaned.map((space) => space.name.toLowerCase())).size < cleaned.length)
      return setError(msg("Space names must be different"));
    setBusy(true);
    setError("");
    try {
      await saveSpaces(cleaned);
      for (const project of Object.values(projects)) {
        const spaceId = spaceOf(project.id);
        if (spaceId !== (project.spaceId ?? "")) await updateProject(project.id, { spaceId });
      }
      closeSpacesDialog();
    } catch (e) {
      setError(e instanceof Error ? msg(e.message) : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void save();
      }}
    >
      {spaces.length > 0 && (
        <ul className="grid gap-2" aria-label={msg("Spaces")}>
          {spaces.map((space, index) => {
            const name = space.name.trim() || msg("New space");
            const count = listed.filter((project) => spaceOf(project.id) === space.id).length;
            return (
              <li key={space.id} className="grid gap-1.5">
                <div className="flex items-center gap-1.5">
                <SpaceLook space={space} name={name} change={(patch) => change(space.id, patch)} />
                <Input
                  autoFocus={draft.focus === space.id}
                  aria-label={msg("Space name")}
                  placeholder={msg("Work, study, personal…")}
                  className="min-w-0 flex-1"
                  value={space.name}
                  maxLength={60}
                  onChange={(event) => change(space.id, { name: event.target.value })}
                />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0 tabular-nums"
                      disabled={!listed.length}
                      aria-label={msg("Projects in {{space}}: {{total}}", { space: name, total: count })}
                    >
                      {msg("Projects")} · {count}
                      <ChevronDown />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="max-w-72">
                    {listed.map((project) => {
                      const owner = spaces.find((item) => item.id === spaceOf(project.id));
                      return (
                        <DropdownMenuCheckboxItem
                          key={project.id}
                          checked={owner?.id === space.id}
                          onSelect={(event) => event.preventDefault()}
                          onCheckedChange={(checked) => setDraft((value) => ({
                            ...value,
                            assigned: { ...value.assigned, [project.id]: checked ? space.id : "" },
                          }))}
                        >
                          <span className="min-w-0 flex-1 truncate">{project.displayName}</span>
                          {owner && owner.id !== space.id && (
                            <span className="max-w-24 truncate text-xs text-muted-foreground">{owner.name}</span>
                          )}
                        </DropdownMenuCheckboxItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
                <div className="flex shrink-0">
                  <Button type="button" variant={expanded === space.id ? "secondary" : "ghost"} size="icon-xs"
                    aria-expanded={expanded === space.id}
                    aria-label={msg("Defaults for {{space}}", { space: name })}
                    onClick={() => setExpanded(expanded === space.id ? "" : space.id)}>
                    <SlidersHorizontal />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-xs" disabled={!index}
                    aria-label={msg("Move {{space}} up", { space: name })} onClick={() => move(index, -1)}>
                    <ArrowUp />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-xs" disabled={index === spaces.length - 1}
                    aria-label={msg("Move {{space}} down", { space: name })} onClick={() => move(index, 1)}>
                    <ArrowDown />
                  </Button>
                  <Button type="button" variant="ghost" size="icon-xs"
                    aria-label={msg("Delete {{space}}", { space: name })}
                    onClick={() => setSpaces(spaces.filter((item) => item.id !== space.id))}>
                    <Trash2 />
                  </Button>
                </div>
                </div>
                {expanded === space.id && <SpaceDefaults space={space} change={(patch) => change(space.id, patch)} />}
              </li>
            );
          })}
        </ul>
      )}
      <Button type="button" variant="ghost" size="sm" className="justify-self-start" disabled={spaces.length >= 32} onClick={add}>
        <Plus />
        {msg("Add space")}
      </Button>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={closeSpacesDialog}>{msg("Cancel")}</Button>
        <Button type="submit" disabled={busy}>{msg("Save")}</Button>
      </DialogFooter>
    </form>
  );
}

export function SpacesDialog() {
  const request = useSpacesDialog((s) => s.request);
  if (!request) return null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) closeSpacesDialog(); }}>
      <DialogContent size="form" className="max-w-[540px]">
        <DialogTitle>{msg("Spaces")}</DialogTitle>
        <DialogDescription>
          {msg("Split projects into areas such as work and study. Deleting a space keeps its projects.")}
        </DialogDescription>
        <SpacesForm request={request} />
      </DialogContent>
    </Dialog>
  );
}
