import { useState } from "react";
import { Check } from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { Command, CommandInput, CommandItem, CommandList } from "../../shared/ui/command";
import { FieldTrigger } from "../../shared/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";

const shown = 100;

export function BranchSelect({ label, value, text, options, fallback, custom, invalid, disabled, onChange }: {
  label: string;
  value?: string;
  text: string;
  options: { name: string; detail?: string }[];
  fallback: string;
  custom?: boolean;
  invalid?: boolean;
  disabled?: boolean;
  onChange: (branch: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const needle = search.trim();
  const rows = options.filter((option) => option.name.toLowerCase().includes(needle.toLowerCase()));
  const choose = (branch: string) => {
    onChange(branch);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setSearch(""); }}>
      <PopoverTrigger asChild>
        <FieldTrigger className="font-mono text-xs" aria-label={label + ": " + text} aria-invalid={invalid || undefined} placeholder={!value} disabled={disabled}>{text}</FieldTrigger>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8} tone="menu" className="w-80 p-0">
        <Command density="menu" shouldFilter={false}>
          <CommandInput variant="menu" aria-label={msg("Search branches")} placeholder={msg("Search branches")} value={search} onValueChange={setSearch} />
          <CommandList className="max-h-60 p-1">
            {!needle && (
              <CommandItem value="default:" onSelect={() => choose("")}>
                <span className="truncate">{fallback}</span>
                {value === "" && <Check className="ml-auto size-3.5" />}
              </CommandItem>
            )}
            {rows.slice(0, shown).map((option) => (
              <CommandItem key={option.name} value={"branch:" + option.name} onSelect={() => choose(option.name)}>
                <span className="truncate font-mono">{option.name}</span>
                <span className="ml-auto flex shrink-0 items-center gap-2 text-muted-foreground">
                  {option.detail}
                  {option.name === value && <Check className="size-3.5" />}
                </span>
              </CommandItem>
            ))}
            {custom && needle && !options.some((option) => option.name === needle) && (
              <CommandItem value={"custom:" + needle} onSelect={() => choose(needle)}>
                <span className="truncate">{msg("Use {{branch}}", { branch: needle })}</span>
              </CommandItem>
            )}
            {!rows.length && !custom && <p className="px-2 py-1.5 text-xs text-muted-foreground">{msg("No branches found")}</p>}
            {rows.length > shown && <p className="px-2 py-1.5 text-xs text-muted-foreground">{msg("Type to narrow the list")}</p>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
