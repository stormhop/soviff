import { msg } from "../../shared/i18n/use-translate";
import { useState } from "react";
import { ChevronDown, ListFilter } from "lucide-react";
import { Button } from "../../shared/ui/button";
import { AgentIcon } from "../../shared/ui/agent-icon";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "../../shared/ui/dropdown-menu";

const groupOptions = ["auto", "none", "workspace", "project", "folder", "agent"] as const;
export type View = {
  group: (typeof groupOptions)[number];
  hideEmpty: boolean;
  agents: string[] | null;
  depth: number;
  sort: "updated" | "created";
  searchSort: "relevance" | "newest";
};
const defaults: View = {
  group: "auto",
  hideEmpty: false,
  agents: null,
  depth: 0,
  sort: "updated",
  searchSort: "relevance",
};
const storageKey = "soviff.history.view";
type AgentChoice = { id: string; label: string };
export function useSessionView() {
  const [view, setView] = useState<View>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(storageKey) || "null");
      if (
        v &&
        groupOptions.includes(v.group) &&
        typeof v.hideEmpty === "boolean" &&
        (v.agents === null ||
          (Array.isArray(v.agents) &&
            v.agents.every((id: unknown) => typeof id === "string"))) &&
        Number.isSafeInteger(v.depth) &&
        v.depth >= 0 &&
        ["updated", "created"].includes(v.sort) &&
        ["relevance", "newest"].includes(v.searchSort)
      )
        return v;
    } catch {}
    return defaults;
  });
  const update = (patch: Partial<View>) => {
    const next = { ...view, ...patch };
    setView(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {}
  };
  return [view, update] as const;
}

export function SessionOptions({
  view,
  update,
  choices,
  searching,
}: {
  view: View;
  update: (patch: Partial<View>) => void;
  choices: AgentChoice[];
  searching: boolean;
}) {
  const changed =
    Number(view.agents !== null) +
    Number(view.group !== defaults.group) +
    Number(view.hideEmpty) +
    Number(view.depth !== defaults.depth);
  const selected = view.agents ?? choices.map((c) => c.id);
  const labels = {
    auto: msg("Automatic"),
    none: msg("No grouping"),
    workspace: msg("Workspace"),
    project: msg("Project"),
    folder: msg("Folder"),
    agent: msg("Agent"),
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          className="relative"
          aria-label={msg("Session History view options")}
        >
          <ListFilter className="size-3" />
          <span className="truncate">
            {view.agents?.length === 1
              ? choices.find((choice) => choice.id === view.agents?.[0])?.label
              : view.agents
                ? msg("Agents")
                : msg("Any agent")}
          </span>
          <ChevronDown className="size-3" />
          {changed > 0 && (
            <span className="absolute -right-1 -top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-4xs font-medium leading-none text-primary-foreground">
              {changed}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <div className="flex items-center justify-between">
          <DropdownMenuLabel>{msg("Agents")}</DropdownMenuLabel>
          <div className="flex">
            <DropdownMenuItem
              disabled={selected.length === choices.length}
              onSelect={(e) => {
                e.preventDefault();
                update({ agents: null });
              }}
            >
              {msg("Select all")}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!selected.length}
              onSelect={(e) => {
                e.preventDefault();
                update({ agents: [] });
              }}
            >
              {msg("Clear")}
            </DropdownMenuItem>
          </div>
        </div>
        {choices.map((c) => (
          <DropdownMenuCheckboxItem
            key={c.id}
            checked={selected.includes(c.id)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) => {
              const ids = checked
                ? [...selected, c.id]
                : selected.filter((id) => id !== c.id);
              update({
                agents: choices.every((choice) => ids.includes(choice.id))
                  ? null
                  : ids,
              });
            }}
          >
            <AgentIcon agent={c.id} />
            {c.label}
          </DropdownMenuCheckboxItem>
        ))}
        {!searching && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{msg("Group")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={view.group}
              onValueChange={(value) =>
                update({ group: value as View["group"] })
              }
            >
              {groupOptions.map((group) => (
                <DropdownMenuRadioItem key={group} value={group}>
                  {labels[group]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={view.hideEmpty}
              onCheckedChange={(checked) => update({ hideEmpty: checked })}
            >
              {msg("Hide empty sessions")}
            </DropdownMenuCheckboxItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                {msg("History depth")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup
                  value={String(view.depth)}
                  onValueChange={(value) => update({ depth: Number(value) })}
                >
                  {[250, 500, 1000, 0].map((limit) => (
                    <DropdownMenuRadioItem key={limit} value={String(limit)}>
                      {limit ? String(limit) : msg("Unlimited")}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        )}
        {changed > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => update(defaults)}>
              {msg("Reset view")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SessionSort({
  view,
  update,
  searching,
  count,
}: {
  view: View;
  update: (patch: Partial<View>) => void;
  searching: boolean;
  count: number;
}) {
  const options = searching
    ? [
        ["relevance", "Most relevant"],
        ["newest", "Newest"],
      ]
    : [
        ["updated", "Last updated"],
        ["created", "Created"],
      ];
  const current = searching ? view.searchSort : view.sort;
  const label = msg(options.find(([key]) => key === current)?.[1] || "");
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-y border-sidebar-border bg-sidebar-accent/60 pl-3 pr-1.5">
      <span className="min-w-0 flex-1 truncate text-xs font-semibold tabular-nums text-foreground">
        {searching
          ? msg("{{count}} results", {
              count,
              defaultValue_one: "{{count}} result",
            })
          : msg("{{count}} sessions", {
              count,
              defaultValue_one: "{{count}} session",
            })}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0"
            aria-label={
              msg("Sort ") +
              (searching ? msg("results") : msg("sessions")) +
              ": " +
              label
            }
          >
            {label}
            <ChevronDown className="text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup
            value={current}
            onValueChange={(key) =>
              update(
                searching
                  ? { searchSort: key as View["searchSort"] }
                  : { sort: key as View["sort"] },
              )
            }
          >
            {options.map(([key, name]) => (
              <DropdownMenuRadioItem key={key} value={key}>
                {msg(name)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
