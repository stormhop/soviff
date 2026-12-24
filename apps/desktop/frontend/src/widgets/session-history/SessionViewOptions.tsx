import { useState } from "react";
import { ListFilter } from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { Button } from "../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import { SessionScanStrip, type ScanStatus } from "./SessionScanStrip";

const groupOptions = ["date", "project", "workspace", "agent", "none"] as const;
export type View = {
  group: (typeof groupOptions)[number];
  disk: boolean;
  hideEmpty: boolean;
  agents: string[] | null;
  sort: "updated" | "created";
  searchSort: "relevance" | "newest";
};
const defaults: View = {
  group: "date",
  disk: true,
  hideEmpty: false,
  agents: null,
  sort: "updated",
  searchSort: "relevance",
};
const storageKey = "soviff.history.view.v2";

function readView(): View {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (
      v &&
      groupOptions.includes(v.group) &&
      typeof v.disk === "boolean" &&
      typeof v.hideEmpty === "boolean" &&
      (v.agents === null || (Array.isArray(v.agents) && v.agents.every((id: unknown) => typeof id === "string"))) &&
      ["updated", "created"].includes(v.sort) &&
      ["relevance", "newest"].includes(v.searchSort)
    )
      return v;
  } catch {}
  return defaults;
}

export function useSessionView() {
  const [view, setView] = useState(readView);
  const update = (patch: Partial<View>) => {
    const next = { ...view, ...patch };
    setView(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {}
  };
  return [view, update] as const;
}

export function SessionOptions({ open, onOpenChange, view, update, choices, searching, scan, scanning }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: View;
  update: (patch: Partial<View>) => void;
  choices: { id: string; label: string }[];
  searching: boolean;
  scan?: ScanStatus;
  scanning: boolean;
}) {
  const changed = Object.keys(defaults).some((key) => view[key as keyof View] !== defaults[key as keyof View]);
  const selected = view.agents ?? choices.map((choice) => choice.id);
  const groupLabels = {
    date: msg("Date"),
    project: msg("Project"),
    workspace: msg("Workspace"),
    agent: msg("Agent"),
    none: msg("No grouping"),
  };
  const keepOpen = (event: Event) => event.preventDefault();
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon-xs"
          variant={changed ? "secondary" : "ghost-muted"}
          aria-label={msg("Session History view options")}
        >
          <ListFilter />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuCheckboxItem
          checked={view.disk}
          onSelect={keepOpen}
          onCheckedChange={(disk) => update({ disk })}
        >
          {msg("Sessions from disk")}
        </DropdownMenuCheckboxItem>
        {view.disk && <SessionScanStrip status={scan} active={scanning} />}
        <DropdownMenuCheckboxItem
          checked={view.hideEmpty}
          onSelect={keepOpen}
          onCheckedChange={(hideEmpty) => update({ hideEmpty })}
        >
          {msg("Hide empty sessions")}
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{msg("Agents")}</DropdownMenuLabel>
        {choices.map((choice) => (
          <DropdownMenuCheckboxItem
            key={choice.id}
            checked={selected.includes(choice.id)}
            onSelect={keepOpen}
            onCheckedChange={(checked) => {
              const ids = checked ? [...selected, choice.id] : selected.filter((id) => id !== choice.id);
              update({ agents: choices.every(({ id }) => ids.includes(id)) ? null : ids });
            }}
          >
            <AgentIcon agent={choice.id} />
            {choice.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        {!searching && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{msg("Group")}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={view.group}
                onValueChange={(group) => update({ group: group as View["group"] })}
              >
                {groupOptions.map((group) => (
                  <DropdownMenuRadioItem key={group} value={group}>{groupLabels[group]}</DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{msg("Sort")}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {searching ? (
              <DropdownMenuRadioGroup
                value={view.searchSort}
                onValueChange={(value) => update({ searchSort: value as View["searchSort"] })}
              >
                <DropdownMenuRadioItem value="relevance">{msg("Most relevant")}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="newest">{msg("Newest")}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            ) : (
              <DropdownMenuRadioGroup
                value={view.sort}
                onValueChange={(value) => update({ sort: value as View["sort"] })}
              >
                <DropdownMenuRadioItem value="updated">{msg("Last updated")}</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="created">{msg("Created")}</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {changed && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => update(defaults)}>{msg("Reset view")}</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
