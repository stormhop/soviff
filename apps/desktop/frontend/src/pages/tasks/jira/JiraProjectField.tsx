import { useState } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "../../../shared/ui/command";
import { FieldLabel, FieldTrigger } from "../../../shared/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { creatableChoices } from "./jira-scope";
import type { JiraProject } from "./types";

export function JiraProjectField({ projects, allowed, checking, value, disabled, onChange }: {
  projects: readonly JiraProject[];
  allowed?: readonly string[];
  checking: boolean;
  value: JiraProject | null;
  disabled?: boolean;
  onChange: (project: JiraProject) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const choices = creatableChoices(projects, allowed, query);
  const label = value ? value.key + " — " + value.name : checking ? msg("Checking your permissions…") : msg("No projects found");
  const row = (project: JiraProject) => (
    <CommandItem
      key={project.id || project.key}
      value={project.key}
      className="text-ui"
      onSelect={() => {
        onChange(project);
        setOpen(false);
        setQuery("");
      }}
    >
      <span className="w-14 shrink-0 truncate font-mono text-2xs text-muted-foreground">{project.key}</span>
      <span className="truncate">{project.name}</span>
      {project.id === value?.id && <Check className="ml-auto size-3.5" />}
    </CommandItem>
  );
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <FieldLabel>{msg("Project")}</FieldLabel>
      <Popover open={open} onOpenChange={(next) => { setOpen(next); setQuery(""); }}>
        <PopoverTrigger asChild>
          <FieldTrigger
            disabled={disabled || (!value && checking)}
            placeholder={!value}
            aria-label={msg("Project") + ": " + label}
            icon={!value && checking ? <LoaderCircle className="animate-spin" /> : undefined}
          >
            {label}
          </FieldTrigger>
        </PopoverTrigger>
        <PopoverContent align="start" tone="panel" className="w-80 p-0">
          <Command shouldFilter={false}>
            <CommandInput value={query} onValueChange={setQuery} placeholder={msg("Filter projects…")} />
            <CommandList className="scrollbar-sleek">
              {choices.open.length > 0 && <CommandGroup>{choices.open.map(row)}</CommandGroup>}
              {choices.denied.length > 0 && <CommandGroup heading={msg("No permission to create issues")}>{choices.denied.map(row)}</CommandGroup>}
              {!choices.open.length && !choices.denied.length && <p role="status" className="p-3 text-xs text-muted-foreground">{msg("No projects found")}</p>}
              {checking && <p role="status" className="px-3 pb-2 text-xs text-muted-foreground">{msg("Checking your permissions…")}</p>}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
