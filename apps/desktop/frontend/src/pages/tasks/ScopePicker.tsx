import { useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "../../shared/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "../../shared/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";

export type ScopeOption = { value: string; label: string; icon: ReactNode; quiet?: boolean };
export type ScopeGroup = { id: string; options: ScopeOption[]; note?: string };

type ScopeListProps = {
  placeholder: string;
  query: string;
  onQueryChange: (query: string) => void;
  groups: readonly ScopeGroup[];
  selected?: string;
  onSelect: (value: string) => void;
};

export function ScopeList({ placeholder, query, onQueryChange, groups, selected, onSelect, autoFocus }: ScopeListProps & { autoFocus?: boolean }) {
  return (
    <Command shouldFilter={false} label={placeholder}>
      <CommandInput autoFocus={autoFocus} value={query} onValueChange={onQueryChange} placeholder={placeholder} />
      <CommandList className="scope-list">
        {groups.filter((group) => group.options.length || group.note).map((group) => (
          <CommandGroup key={group.id}>
            {group.options.map((option) => (
              <CommandItem
                key={option.value}
                value={option.value}
                className="text-ui"
                data-quiet={option.quiet || undefined}
                data-current={option.value === selected || undefined}
                onSelect={() => onSelect(option.value)}
              >
                {option.icon}
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.value === selected && <Check className="size-3.5 shrink-0" />}
              </CommandItem>
            ))}
            {group.note && <p className="px-2 py-1.5 text-xs text-muted-foreground" role="status">{group.note}</p>}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}

export function ScopePicker({ name, label, icon, onOpenChange, onSelect, onQueryChange, ...list }: ScopeListProps & {
  name: string;
  label: string;
  icon: ReactNode;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = (next: boolean) => {
    setOpen(next);
    onQueryChange("");
    onOpenChange?.(next);
  };
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="toolbar" className="scope-trigger min-w-0 max-w-70 shrink font-normal" aria-label={name + ": " + label}>
          {icon}
          <span className="truncate">{label}</span>
          <ChevronDown className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" tone="panel" className="w-80 p-0">
        <ScopeList
          {...list}
          onQueryChange={onQueryChange}
          onSelect={(value) => {
            toggle(false);
            onSelect(value);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
