import { type ReactElement, useId, useState } from "react";
import { Check, ChevronsUpDown, GitBranch, Search } from "lucide-react";
import { useTranslate } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";

export type RepositoryChoice = { id: string; name: string; branch?: string; chat: boolean };

function Name({ item }: { item: RepositoryChoice }) {
  return (
    <>
      <span className="max-w-1/2 shrink-0 truncate font-medium">{item.name}</span>
      {item.branch && <span className="flex min-w-0 items-center gap-1 font-mono text-xs text-muted-foreground"><GitBranch className="size-3 shrink-0" /><span className="truncate">{item.branch}</span></span>}
    </>
  );
}

export function RepositoryPicker({ items, value, onChange, trigger }: {
  items: readonly RepositoryChoice[];
  value: string;
  onChange: (id: string) => void;
  trigger?: ReactElement;
}) {
  const { msg } = useTranslate();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = items.find((item) => item.id === value);
  const rows = items.filter((item) => (item.name + " " + (item.branch ?? "")).toLowerCase().includes(query.trim().toLowerCase()));
  const choose = (item?: RepositoryChoice) => {
    if (!item) return;
    onChange(item.id);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setQuery("");
        setActive(Math.max(0, items.findIndex((item) => item.id === value)));
      }}
    >
      <PopoverTrigger asChild>
        {trigger ?? <Button type="button" variant="outline" className="w-full min-w-0 justify-start gap-2 font-normal" disabled={!items.length} aria-label={msg("Repository") + (selected ? ": " + selected.name : "")}>
          {selected ? <Name item={selected} /> : <span className="text-muted-foreground">{msg("No repositories found")}</span>}
          <span className="flex-1" />
          <ChevronsUpDown className="size-3 shrink-0 opacity-50" />
        </Button>}
      </PopoverTrigger>
      <PopoverContent align={trigger ? "end" : "start"} className={trigger ? "w-[380px] max-w-[94vw] p-0" : "w-(--radix-popover-trigger-width) p-0"}>
        <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            surface="embedded"
            className="text-xs"
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls={id}
            aria-activedescendant={rows[active] ? id + rows[active].id : undefined}
            value={query}
            placeholder={msg("Search repositories")}
            aria-label={msg("Search repositories")}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") choose(rows[active]);
              else if (event.key === "ArrowDown") setActive(Math.min(active + 1, rows.length - 1));
              else if (event.key === "ArrowUp") setActive(Math.max(active - 1, 0));
              else return;
              event.preventDefault();
              event.stopPropagation();
            }}
          />
        </div>
        <div id={id} role="listbox" aria-label={msg("Repository")} className="scrollbar-sleek max-h-64 overflow-y-auto p-1 pr-4">
          {rows.map((item, index) => (
            <button
              key={item.id}
              id={id + item.id}
              ref={index === active ? (element) => element?.scrollIntoView({ block: "nearest" }) : undefined}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={item.id === value}
              data-active={index === active || undefined}
              className="jira-row"
              onClick={() => choose(item)}
            >
              <Name item={item} />
              <span className="flex-1" />
              {item.chat && <small>{msg("has a chat for this issue")}</small>}
              {item.id === value && <Check className="size-3.5 shrink-0" />}
            </button>
          ))}
          {!rows.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">{msg("No repositories found")}</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
