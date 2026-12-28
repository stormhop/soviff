import { ProjectlessCreate } from "../../../widgets/sidebar/ui/ProjectlessCreate";
import { FolderOpen, Globe, MessageSquarePlus } from "lucide-react";
import type { Space } from "../../../entities/session/model/generated";
import { spaceName } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import { showAdmission } from "../../onboarding/admission";
import { SpaceServices } from "../../settings/ui/spaces/SpaceServices";

export function EmptySpace({ space }: { space: Space }) {
  return (
    <section className="flex h-full min-h-0 w-full overflow-y-auto p-6" aria-label={spaceName(space)}>
      <div className="m-auto grid w-full max-w-md gap-5 pb-[8vh]">
        <div className="flex min-w-0 items-center gap-3">
          <span className="space-tile size-10!"><SpaceIcon space={space} className="size-5" /></span>
          <div className="min-w-0">
            <h1 className="truncate text-heading font-semibold">{spaceName(space)}</h1>
            <p className="text-xs text-muted-foreground">{msg("Start a chat or add a project.")}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <ProjectlessCreate><Button variant="outline"><MessageSquarePlus />{msg("New chat without a project")}</Button></ProjectlessCreate>
          <Button onClick={() => showAdmission("existing")}><FolderOpen />{msg("Browse folder…")}</Button>
          <Button variant="outline" onClick={() => showAdmission("clone")}><Globe />{msg("Clone from URL…")}</Button>
        </div>
        <div className="border-y border-border"><SpaceServices space={space} compact /></div>
      </div>
    </section>
  );
}
