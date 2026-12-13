import { msg } from "../../shared/i18n/use-translate";
import { ArrowDown, ArrowUp, Circle, CircleCheck, CircleDot, CirclePause, GitPullRequest, ListFilter, Plus, Settings, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Project } from "../../entities/workspace/model/generated-workspace";
import { workspaceStatusLabel, type WorkspaceBoardStatus } from "../../entities/workspace/model/workspace-statuses";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { Hint } from "../../shared/ui/Hint";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { SelectField } from "../../shared/ui/select";

const icons = { circle: Circle, dot: CircleDot, progress: CirclePause, review: CircleCheck, done: CircleCheck, pull: GitPullRequest };
const colors = {
  neutral: "var(--muted-foreground)",
  amber: "var(--status-warning)",
  green: "var(--status-success)",
  sand: "var(--board-sand)",
  blue: "var(--agent-working)",
  violet: "var(--status-merged)",
  rose: "var(--board-rose)",
};
const iconOptions = [
  ["circle", "Circle"], ["dot", "Dot"], ["progress", "Progress"],
  ["review", "Review"], ["done", "Check"], ["pull", "Pull request"],
].map(([value, label]) => ({ value, label }));
const colorOptions = Object.keys(colors).map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }));

export function statusColor(status: WorkspaceBoardStatus) {
  return colors[status.color as keyof typeof colors] ?? colors.neutral;
}

export function WorkspaceStatusIcon({ status }: { status: WorkspaceBoardStatus }) {
  const Icon = icons[status.icon as keyof typeof icons] ?? CircleDot;
  return <Icon className="size-3.5 shrink-0" style={{ color: statusColor(status) }} />;
}

export type BoardFilters = {
  hiddenProjectIds: string[];
  showSleeping: boolean;
  showPrimary: boolean;
  sort: "activity" | "name" | "manual";
};

export function WorkspaceBoardFilter({ projects, filters, set }: {
  projects: Project[];
  filters: BoardFilters;
  set: (filters: BoardFilters) => void;
}) {
  return (
    <DropdownMenu modal={false}>
      <Hint label={msg("Filter workspaces")}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="board-icon-button" aria-label={msg("Filter workspaces")}>
            <ListFilter size={14} />
          </button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>{msg("Show")}</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={filters.showPrimary} onCheckedChange={(showPrimary) => set({ ...filters, showPrimary })}>{msg("Default branch")}</DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={filters.showSleeping} onCheckedChange={(showSleeping) => set({ ...filters, showSleeping })}>{msg("Sleeping")}</DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{msg("Projects")}</DropdownMenuLabel>
        {projects.map((project) => (
          <DropdownMenuCheckboxItem
            key={project.id}
            checked={!filters.hiddenProjectIds.includes(project.id)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) => set({
              ...filters,
              hiddenProjectIds: checked ? filters.hiddenProjectIds.filter((id) => id !== project.id) : [...filters.hiddenProjectIds, project.id],
            })}
          >
            {project.displayName}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{msg("Sort workspaces")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={filters.sort} onValueChange={(sort) => set({ ...filters, sort: sort as BoardFilters["sort"] })}>
          <DropdownMenuRadioItem value="activity">{msg("Last activity")}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="name">{msg("Name")}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="manual">{msg("Manual order")}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function WorkspaceBoardSettings({ all, save }: {
  all: WorkspaceBoardStatus[];
  save: (statuses: WorkspaceBoardStatus[]) => void;
}) {
  const [name, setName] = useState("");
  const statuses = all.filter((status) => !status.hidden);
  function patch(id: string, value: Partial<WorkspaceBoardStatus>) {
    save(all.map((status) => status.id === id ? { ...status, ...value } : status));
  }
  function move(index: number, offset: number) {
    const source = statuses[index], target = statuses[index + offset];
    if (!target) return;
    save(all.map((status) => status.id === source.id ? target : status.id === target.id ? source : status));
  }
  function add() {
    const label = name.trim();
    if (!label || statuses.some((status) => status.label.toLowerCase() === label.toLowerCase())) return;
    const existing = all.find((status) => status.hidden && status.label.toLowerCase() === label.toLowerCase());
    if (existing) patch(existing.id, { hidden: false });
    else save([...all, { id: crypto.randomUUID(), label, color: "neutral", icon: "dot" }]);
    setName("");
  }
  return (
    <Popover>
      <Hint label={msg("Board settings")}>
        <PopoverTrigger asChild>
          <button type="button" className="board-icon-button" aria-label={msg("Workspace board settings")}>
            <Settings size={14} />
          </button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent align="end" sideOffset={8} tone="menu" aria-label={msg("Board settings")} className="w-80">
        <div className="scrollbar-sleek max-h-[min(70vh,600px)] space-y-1 overflow-y-auto p-2">
          <h2 className="px-1 pb-1 text-xs font-medium text-muted-foreground">{msg("Statuses")}</h2>
          {statuses.map((status, index) => (
            <div className="grid gap-1 rounded-md border border-border p-1.5" key={status.id}>
              <div className="flex items-center gap-1">
                <WorkspaceStatusIcon status={status} />
                <input
                  key={status.label}
                  aria-label={msg("Rename ") + workspaceStatusLabel(status)}
                  className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                  defaultValue={workspaceStatusLabel(status)}
                  maxLength={60}
                  onBlur={(event) => {
                    const value = event.currentTarget.value.trim();
                    if (value && value !== workspaceStatusLabel(status)) patch(status.id, { label: value });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") return;
                    event.stopPropagation();
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
                <button type="button" className="board-icon-button" disabled={!index} aria-label={msg("Move ") + workspaceStatusLabel(status) + msg(" left")} onClick={() => move(index, -1)}><ArrowUp size={13} /></button>
                <button type="button" className="board-icon-button" disabled={index === statuses.length - 1} aria-label={msg("Move ") + workspaceStatusLabel(status) + msg(" right")} onClick={() => move(index, 1)}><ArrowDown size={13} /></button>
                <button type="button" className="board-icon-button" disabled={statuses.length === 1} aria-label={msg("Remove ") + workspaceStatusLabel(status)} onClick={() => patch(status.id, { hidden: true })}><Trash2 size={13} /></button>
              </div>
              <div className="flex gap-1 pl-4">
                <SelectField aria-label={workspaceStatusLabel(status) + msg(" color")} size="xs" value={status.color} options={colorOptions} onValueChange={(color) => patch(status.id, { color })} />
                <SelectField aria-label={workspaceStatusLabel(status) + msg(" icon")} size="xs" value={status.icon} options={iconOptions} onValueChange={(icon) => patch(status.id, { icon })} />
              </div>
            </div>
          ))}
          <form className="flex gap-1 pt-1" onSubmit={(event) => { event.preventDefault(); add(); }}>
            <input
              aria-label={msg("New status name")}
              placeholder={msg("New status")}
              className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs"
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => { if (event.key !== "Escape") event.stopPropagation(); }}
            />
            <button type="submit" className="board-icon-button" aria-label={msg("Add status")} disabled={!name.trim()}><Plus size={14} /></button>
          </form>
        </div>
      </PopoverContent>
    </Popover>
  );
}
