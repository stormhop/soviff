import { msg } from "../../../shared/i18n/use-translate";
import { ChevronRight, FolderOpen, GitBranchPlus, Globe, Layers, Plus } from "lucide-react";
import { nativeWindow } from "../../../app/platform";
import { showAdmission } from "../../../pages/onboarding/admission";
import { api } from "../../../shared/api/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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

export function AddProjectMenu({ create }: { create?: () => void }) {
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
        <TooltipContent side="right" sideOffset={6}>{msg("Add project or workspace")}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="right" align="start" sideOffset={6} className="w-max [--menu-min-width:15rem]">
        {create && <>
          <DropdownMenuItem onSelect={create}>
            <GitBranchPlus />{msg("New workspace")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>}
        <div className="flex min-h-[26px] items-center justify-between gap-3 py-0.5 pr-1 pl-2.5">
          <span className="shrink-0 whitespace-nowrap text-2xs font-semibold text-muted-foreground">{msg("Add project")}</span>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger variant="header-chip" hideChevron aria-label={msg("Project host: This computer")}>{msg("This computer")}<ChevronRight className="size-3 opacity-75" />
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent sideOffset={8} alignOffset={-4} className="w-64">
              <DropdownMenuLabel>{msg("Project host")}</DropdownMenuLabel>
              <DropdownMenuItem>
                <span aria-hidden="true">●</span>
                <span>{msg("This computer")}</span>
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </div>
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
        <DropdownMenuItem onSelect={() => openSpacesDialog({ create: true })}>
          <Layers />{msg("New space…")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
