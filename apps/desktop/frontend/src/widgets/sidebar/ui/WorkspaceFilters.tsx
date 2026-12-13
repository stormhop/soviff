import { useRef, type Dispatch, type SetStateAction } from "react";
import { PanelLeft, Search, SlidersHorizontal } from "lucide-react";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import { msg } from "../../../shared/i18n/use-translate";
import { Hint } from "../../../shared/ui/Hint";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem as Check,
  DropdownMenuItem as Item,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuSeparator,
} from "../../../shared/ui/dropdown-menu";
import { defaultFilters, groupingOptions, visibilityOptions, type Filters } from "../model/sidebar-rows";

const slotLabels: Record<string, string> = {
  branch: "Branch",
  status: "Status",
  links: "Linked items",
  comment: "Comment",
  chats: "Chats",
};
export const slotsDefault = Object.keys(slotLabels);
const sorts = { manual: "Manual order", name: "Name", activity: "Last activity", agent: "Agent activity" };

export function WorkspaceFilters({
  compact,
  filters,
  setFilters,
  slots,
  setSlots,
  projects,
  filtered,
  foldAll,
  showActivity,
  search,
}: {
  compact: boolean;
  filters: Filters;
  setFilters: Dispatch<SetStateAction<Filters>>;
  slots: string[];
  setSlots: Dispatch<SetStateAction<string[]>>;
  projects: Project[];
  filtered: boolean;
  foldAll: (collapse: boolean) => void;
  showActivity?: () => void;
  search: (open: boolean) => void;
}) {
  const openingSearch = useRef(false);
  const label = msg("Filter workspace visibility");
  const slot = (key: string) => (
    <Check
      key={key}
      checked={slots.includes(key)}
      onCheckedChange={(enabled) => setSlots((current) =>
        enabled ? [...new Set([...current, key])] : current.filter((item) => item !== key))}
    >
      {msg(slotLabels[key])}
    </Check>
  );
  return (
    <DropdownMenu>
      <Hint label={label}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="ws-filter" aria-label={label} data-filtered={filtered || undefined}>
            <SlidersHorizontal size={14} />
          </button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent
        className="ws-filter-menu"
        align="end"
        onCloseAutoFocus={(event) => {
          if (!openingSearch.current) return;
          event.preventDefault();
          openingSearch.current = false;
          search(true);
        }}
      >
        {compact ? (
          <Item onSelect={() => { openingSearch.current = true; }}>
            <Search size={14} />{msg("Filter by name")}
          </Item>
        ) : (
          <div className="border-b border-border p-1.5">
            <input
              aria-label={msg("Filter workspaces")}
              placeholder={msg("Filter workspaces")}
              value={filters.query}
              onKeyDown={(e) => {
                if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation();
              }}
              onChange={(e) => setFilters({ ...filters, query: e.target.value })}
              className="w-full rounded-md bg-muted px-2 py-1 text-xs outline-none"
            />
          </div>
        )}
        {compact && <Check
          checked={!!filters.onlyOpen}
          onCheckedChange={(onlyOpen) => setFilters({ ...filters, onlyOpen: !!onlyOpen })}
        >
          {msg("Only projects with sessions")}
        </Check>}
        <DropdownMenuSeparator />
        <Check checked={compact} onCheckedChange={() => setFilters({ ...filters, group: "project", view: "sessions" })}>
          {msg("Open sessions")}
        </Check>
        <Check checked={!compact} onCheckedChange={() => {
          search(false);
          setFilters({ ...filters, view: "workspaces" });
        }}>
          {msg("Workspace details")}
        </Check>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{msg("Projects")}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 max-w-72 overflow-y-auto">
            {projects.filter((p) => !p.hiddenAt).map((p) => (
              <Check
                key={p.id}
                checked={!filters.hiddenProjects.includes(p.id)}
                onCheckedChange={(v) =>
                  setFilters({
                    ...filters,
                    hiddenProjects: v
                      ? filters.hiddenProjects.filter((id) => id !== p.id)
                      : [...filters.hiddenProjects, p.id],
                  })
                }
              >
                <span className="truncate">{p.displayName}</span>
              </Check>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{msg("Show")}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {compact && slot("branch")}
            {(Object.keys(visibilityOptions) as (keyof typeof visibilityOptions)[]).map((k) => (
              <Check
                key={k}
                checked={!filters.hidden.includes(k)}
                onCheckedChange={(v) =>
                  setFilters({
                    ...filters,
                    hidden: v ? filters.hidden.filter((f) => f !== k) : [...filters.hidden, k],
                  })
                }
              >
                {msg(visibilityOptions[k])}
              </Check>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {!compact && <DropdownMenuSub>
          <DropdownMenuSubTrigger>{msg("Show on workspace cards")}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>{slotsDefault.map(slot)}</DropdownMenuSubContent>
        </DropdownMenuSub>}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{msg("Group by")}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {(Object.keys(groupingOptions) as (keyof typeof groupingOptions)[]).map((group) => (
              <Check key={group} checked={(filters.group ?? "project") === group}
                onSelect={() => setFilters({ ...filters, group })}>
                {msg(groupingOptions[group])}
              </Check>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{msg("Sort by")}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {(Object.keys(sorts) as (keyof typeof sorts)[]).map((mode) => (
              <Check key={mode} checked={(filters.sort ?? "manual") === mode}
                onSelect={() => setFilters({ ...filters, sort: mode })}>
                {msg(sorts[mode])}
              </Check>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {filtered && <Item onSelect={() => {
          search(false);
          setFilters({ ...filters, ...defaultFilters, onlyOpen: false });
        }}>{msg("Clear")}</Item>}
        <DropdownMenuSeparator />
        <Item onSelect={() => foldAll(true)}>{msg("Collapse all")}</Item>
        <Item onSelect={() => foldAll(false)}>{msg("Expand all")}</Item>
        {showActivity && (
          <Item onSelect={showActivity}><PanelLeft size={14} />{msg("Show activity in sidebar")}</Item>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
