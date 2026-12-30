import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { api } from "../../../shared/api/client";
import { msg as en } from "../../../shared/i18n/english";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../../../shared/ui/command";
import { FieldLabel, FieldTrigger } from "../../../shared/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { formatHostedError } from "../hosted-error";
import type { LabelScope } from "./MergeLabels";

export type Choice = { id?: number; number?: number; name: string; workspaceId?: string };

export function OptionPicker({
  scope,
  field,
  value,
  local,
  disabled,
  onChange,
}: {
  scope: LabelScope;
  field: "sourceBranch" | "targetBranch" | "milestone";
  value: Choice;
  local?: Choice[];
  disabled?: boolean;
  onChange: (choice: Choice) => void;
}) {
  const [open, show] = useState(false);
  const [search, find] = useState("");
  const branch = field !== "milestone";
  const label = field === "sourceBranch" ? en("Source branch") : branch ? en("Target branch") : en("Milestone");
  const empty = branch ? en("Choose a branch") : en("None");
  const choices = useQuery({
    queryKey: ["review-options", scope, field, search.trim()],
    queryFn: ({ signal }) =>
      api<Choice[]>("hosted/inbox/options", { ...scope, id: field, query: search.trim() }, signal),
    enabled: open,
    retry: false,
    staleTime: 30_000,
    placeholderData: (previous, last) => (JSON.stringify(last?.queryKey[1]) === JSON.stringify(scope) ? previous : undefined),
  });
  const choose = (item: Choice) => {
    onChange(item);
    show(false);
    find("");
  };
  const text = search.trim().toLowerCase();
  const checkouts = (local ?? []).filter((row) => row.name.toLowerCase().includes(text));
  const remote = (choices.data ?? []).filter((row) => !local?.some((known) => known.name === row.name));
  const item = (row: Choice) => (
    <CommandItem key={row.workspaceId || row.id || row.name} value={row.workspaceId || row.name} className="text-ui" onSelect={() => choose(row)}>
      <span className="truncate">{row.name}</span>
      {row.name === value.name && row.workspaceId === value.workspaceId && <Check className="ml-auto" />}
    </CommandItem>
  );
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <FieldLabel>{label}</FieldLabel>
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger asChild>
          <FieldTrigger disabled={disabled} aria-label={label + ": " + (value.name || empty)} placeholder={!value.name}>
            {value.name || empty}
          </FieldTrigger>
        </PopoverTrigger>
        <PopoverContent align="start" tone="panel" className="w-72 p-0">
          <Command shouldFilter={false}>
            <CommandInput
              value={search}
              onValueChange={find}
              placeholder={branch ? en("Search branches") : en("Search milestones")}
            />
            <CommandList>
              {!branch && (
                <CommandItem onSelect={() => choose({ id: 0, name: "" })}>{en("None")}</CommandItem>
              )}
              {checkouts.length > 0 && <CommandGroup heading={en("On this computer")}>{checkouts.map(item)}</CommandGroup>}
              {remote.length > 0 && (checkouts.length > 0 ? <CommandGroup heading={scope.provider}>{remote.map(item)}</CommandGroup> : remote.map(item))}
              {choices.error ? (
                <p className="p-3 text-xs text-destructive" role="alert">
                  {formatHostedError(scope.provider, choices.error)}
                </p>
              ) : (
                choices.isPending ? <p role="status" className="p-3 text-xs text-muted-foreground">{en("Loading…")}</p> : <CommandEmpty>{en("No matches")}</CommandEmpty>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
