import { msg } from "../../../shared/i18n/use-translate";
import { Folders, FolderOpen, Globe, Layers, Plus } from "lucide-react";
import { nativeWindow } from "../../../app/platform";
import { showAdmission } from "../../../pages/onboarding/admission";
import { api } from "../../../shared/api/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../shared/ui/tooltip";
import { openSpacesDialog } from "../../../features/spaces/spaces-dialog";
import { reportError } from "./WorkspaceMenu";

async function browseFolder() {
  if (!nativeWindow) {
    showAdmission("existing");
    return;
  }
  const path = await api<string>("pick");
  if (path) showAdmission("existing", undefined, path);
}

export function AddProjectMenu({ createGroup }: { createGroup?: () => void }) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={msg("Add project")}>
              <Plus size={16} />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={6}>{msg("Add project, group or space")}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="right" align="start" sideOffset={6} className="w-max [--menu-min-width:15rem]">
        <DropdownMenuLabel>{msg("Add project")}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => void browseFolder().catch(reportError)}>
          <FolderOpen />
          <span>{msg("Browse folder…")}</span>
          <span className="ml-auto text-xs text-muted-foreground" aria-hidden="true">↵</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => showAdmission("clone")}>
          <Globe />{msg("Clone from URL…")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => showAdmission("new")}>
          <Plus />{msg("Create new project…")}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!createGroup} onSelect={createGroup}>
          <Folders />{msg("New group…")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openSpacesDialog({ create: true })}>
          <Layers />{msg("New space…")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
