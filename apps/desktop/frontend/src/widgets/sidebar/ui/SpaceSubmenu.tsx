import { Layers, Plus } from "lucide-react";
import { useSpaces } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import { openSpacesDialog } from "../../../features/spaces/spaces-dialog";
import { msg } from "../../../shared/i18n/use-translate";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "../../../shared/ui/dropdown-menu";

export function SpaceSubmenu({ current, move, projectIds }: {
  current?: string;
  move: (spaceId: string) => void;
  projectIds: string[];
}) {
  const spaces = useSpaces();
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Layers />
        {msg("Move to space")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-w-72">
        {spaces.map((space) => (
          <DropdownMenuItem key={space.id} disabled={current === space.id} onSelect={() => move(space.id)}>
            <SpaceIcon space={space} />
            <span className="truncate">{space.name}</span>
          </DropdownMenuItem>
        ))}
        {current !== "" && <DropdownMenuItem onSelect={() => move("")}>{msg("Remove from space")}</DropdownMenuItem>}
        {spaces.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => openSpacesDialog({ create: true, projectIds })}>
          <Plus />
          {msg("New space…")}
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
