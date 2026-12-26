import { useDroppable } from "@dnd-kit/core";
import type { Space } from "../../../entities/session/model/generated";
import { spaceName } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import { msg } from "../../../shared/i18n/use-translate";

export const spaceDropId = (id: string) => "space:" + id;
export const droppedSpace = (id: string) => (id.startsWith("space:") ? id.slice(6) : "");

function Target({ space }: { space: Space }) {
  const { setNodeRef, isOver } = useDroppable({ id: spaceDropId(space.id) });
  return (
    <div ref={setNodeRef} className="ws-space-target" data-over={isOver || undefined}>
      <SpaceIcon space={space} className="size-3.5" />
      <span className="truncate">{spaceName(space)}</span>
    </div>
  );
}

export function SpaceDropTargets({ spaces }: { spaces: Space[] }) {
  return (
    <div className="ws-space-targets scrollbar-sleek">
      <p>{msg("Move to space")}</p>
      {spaces.map((space) => <Target key={space.id} space={space} />)}
    </div>
  );
}
