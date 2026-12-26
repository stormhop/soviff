import { Layers, Plus } from "lucide-react";
import { spaceName, useSpaces } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import { openSpaceDialog } from "../../../features/spaces/space-dialogs";
import { msg } from "../../../shared/i18n/use-translate";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "../../../shared/ui/dropdown-menu";

export function SpaceSubmenu({ current, projectIds }: { current?: string; projectIds: string[] }) {
  const spaces = useSpaces();
  const others = spaces.filter((space) => space.id !== current);
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Layers />
        {msg("Move to space")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-w-72">
        {others.map((space) => (
          <DropdownMenuItem key={space.id} onSelect={() => openSpaceDialog({ kind: "move", projectIds, spaceId: space.id })}>
            <SpaceIcon space={space} />
            <span className="truncate">{spaceName(space)}</span>
          </DropdownMenuItem>
        ))}
        {others.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => openSpaceDialog({ kind: "create", projectIds })}>
          <Plus />
          {msg("New space…")}
        </DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
