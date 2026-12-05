import { msg } from "../../shared/i18n/use-translate";
import { t } from "../../shared/i18n/use-translate";
import { useState } from "react";
import { ChevronDown, FolderGit2 } from "lucide-react";
import type { Project } from "../../entities/workspace/model/generated-workspace";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "../../shared/ui/popover";
import {
  Command,
  CommandInput,
  CommandList,
  CommandItem,
  CommandEmpty,
} from "../../shared/ui/command";
import { Button } from "../../shared/ui/button";

import { showAdmission } from "../../pages/onboarding/admission";

export function ProjectPicker({
  projects,
  selected,
  choose,
  onError,
}: {
  projects: Project[];
  selected?: Project;
  choose: (id: string) => void;
  onError: (e: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  return (
    <div className="nw-group">
      {t("auto.components.NewWorkspaceComposerCard.969a8bff66", "Project")}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            aria-label={msg("Project")}
            variant="outline"
            className="w-full justify-start text-foreground"
          >
            <FolderGit2 />
            {selected?.displayName || msg("Select project")}
            <ChevronDown className="ml-auto" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="nw-projects">
          <Command shouldFilter={false}>
            <CommandInput
              placeholder={msg("Search projects")}
              value={query}
              onValueChange={setQuery}
            />
            <CommandList>
              <CommandEmpty>{msg("No projects match your search.")}</CommandEmpty>
              {projects
                .filter((p) =>
                  (p.displayName + " " + p.path)
                    .toLowerCase()
                    .includes(query.toLowerCase()),
                )
                .slice(0, 50)
                .map((p) => (
                  <CommandItem
                    key={p.id}
                    value={p.id}
                    onSelect={() => {
                      choose(p.id);
                      setOpen(false);
                    }}
                  >
                    {p.displayName}
                    <small>{p.path}</small>
                  </CommandItem>
                ))}
              <CommandItem
                onSelect={() => {
                  setOpen(false);
                  showAdmission("menu", (p) => {
                    if (p.kind === "git") choose(p.id);
                    else
                      onError(
                        msg("Folder added. Choose a Git repository for a worktree."),
                      );
                  });
                }}
              >
                {t("newWorkspace.addProject", "Add project…")}
              </CommandItem>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
