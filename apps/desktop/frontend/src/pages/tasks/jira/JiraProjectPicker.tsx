import { Input } from "../../../shared/ui/input";
import { useMemo, useState } from "react";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../../../shared/ui/popover";
import { Button } from "../../../shared/ui/button";
import { cn } from "@/lib/utils";
import { msg } from "../../../shared/i18n/use-translate";
import type { JiraProject } from "./types";

interface JiraProjectPickerProps {
  projects: JiraProject[];
  selectedProjectKey: string;
  onSelect: (projectKey: string) => void;
  loading?: boolean;
}

export function JiraProjectPicker({
  projects,
  selectedProjectKey,
  onSelect,
  loading,
}: JiraProjectPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const selected = useMemo(
    () => projects.find((p) => p.key === selectedProjectKey) ?? null,
    [projects, selectedProjectKey],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.key.toLowerCase().includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.siteName ?? "").toLowerCase().includes(q),
    );
  }, [projects, search]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          role="combobox"
          aria-expanded={open}
          aria-label={msg("Jira project")}
          className="h-7 max-w-[240px] justify-between gap-1.5 px-2.5 text-xs font-normal"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            {selected ? (
              <>
                <span className="shrink-0 font-mono text-2xs font-medium text-muted-foreground">
                  {selected.key}
                </span>
                <span className="truncate">{selected.name}</span>
              </>
            ) : (
              <span className="truncate">
                {loading ? msg("Loading projects…") : msg("All Jira projects")}
              </span>
            )}
          </span>
          <ChevronsUpDown className="size-3 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[290px] p-0">
        <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            surface="embedded"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={msg("Filter projects…")}
            className="text-xs"
            autoFocus
          />
        </div>
        <div className="scrollbar-sleek max-h-[280px] overflow-y-auto p-1 pr-4">
          <button
            type="button"
            className={cn(
              "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent",
              selectedProjectKey === "" && "bg-accent/70 font-medium",
            )}
            onClick={() => {
              onSelect("");
              setOpen(false);
            }}
          >
            <Check
              className={cn(
                "size-3.5 shrink-0",
                selectedProjectKey === "" ? "opacity-100" : "opacity-0",
              )}
            />
            <span className="truncate">{msg("All Jira projects")}</span>
          </button>
          {filtered.map((project) => {
            const isSelected = project.key === selectedProjectKey;
            return (
              <button
                key={`${project.siteId ?? ""}:${project.id || project.key}`}
                type="button"
                className={cn(
                  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent",
                  isSelected && "bg-accent/70 font-medium",
                )}
                onClick={() => {
                  onSelect(project.key);
                  setOpen(false);
                }}
              >
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    isSelected ? "opacity-100" : "opacity-0",
                  )}
                />
                <span className="w-14 shrink-0 truncate font-mono text-2xs text-muted-foreground">
                  {project.key}
                </span>
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">
              {msg("No projects found")}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
