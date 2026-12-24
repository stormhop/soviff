import { ChevronDown, Folders, Layers, Plus, SlidersHorizontal } from "lucide-react";
import { selectSpace, useActiveSpace, useSpaces } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import { openSpacesDialog } from "../../../features/spaces/spaces-dialog";
import { getCommandShortcut } from "../../../shared/commands";
import { msg } from "../../../shared/i18n/use-translate";
import { Hint } from "../../../shared/ui/Hint";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";

export function SpaceSwitcher({ waiting, createGroup }: { waiting: ReadonlyMap<string, number>; createGroup?: () => void }) {
  const spaces = useSpaces();
  const active = useActiveSpace();
  if (!spaces.length) return null;
  const name = active?.name ?? msg("All projects");
  const elsewhere = active ? [...waiting].reduce((sum, [id, count]) => id === active.id ? sum : sum + count, 0) : 0;
  const attention = elsewhere > 0 ? msg("Needs you in other spaces: {{total}}", { total: elsewhere }) : "";
  const badge = (id: string) => {
    const count = waiting.get(id);
    return count ? (
      <span className="ws-space-waiting" aria-label={msg("{{count}} needs you", { count })}>{count}</span>
    ) : null;
  };
  return (
    <DropdownMenu>
      <Hint label={attention || msg("Switch space")} keys={getCommandShortcut("next-space")?.join(",")} side="right">
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="ws-space-switcher"
            aria-label={[msg("Space: {{space}}", { space: name }), attention].filter(Boolean).join(". ")}
          >
            {active ? <SpaceIcon space={active} /> : <Layers className="size-3.5 shrink-0" />}
            <span className="truncate">{name}</span>
            {attention && <span className="ws-space-dot" />}
            <ChevronDown className="ws-space-chevron" size={13} />
          </button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" className="min-w-52 max-w-72">
        <DropdownMenuRadioGroup value={active?.id ?? ""} onValueChange={selectSpace}>
          <DropdownMenuRadioItem value="" indicator="check">
            <Layers />
            <span className="flex-1 truncate">{msg("All projects")}</span>
          </DropdownMenuRadioItem>
          {spaces.map((space) => (
            <DropdownMenuRadioItem key={space.id} value={space.id} indicator="check">
              <SpaceIcon space={space} />
              <span className="flex-1 truncate">{space.name}</span>
              {badge(space.id)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        {createGroup && (
          <DropdownMenuItem onSelect={createGroup}>
            <Folders />
            {msg("New group…")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => openSpacesDialog({ create: true })}>
          <Plus />
          {msg("New space…")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openSpacesDialog()}>
          <SlidersHorizontal />
          {msg("Manage spaces…")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
