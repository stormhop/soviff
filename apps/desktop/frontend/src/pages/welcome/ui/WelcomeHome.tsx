import { BrandMark } from "../../../widgets/app-shell/ui/BrandMark";
import { msg } from "../../../shared/i18n/use-translate";
import { projectSpaceId, useActiveSpace, useSpaces } from "../../../entities/space/model/spaces";
import { EmptySpace } from "./EmptySpace";
import { ProjectlessCreate } from "../../../widgets/sidebar/ui/ProjectlessCreate";
import { FolderPlus, MessageSquarePlus, Star } from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { repositoryUrl } from "../../../shared/lib/problem-report";
import { Button } from "../../../shared/ui/button";
import { showAdmission } from "../../onboarding/admission";

export function WelcomeHome() {
  const hasProjects = useProjectsStore((s) => s.ids.length > 0);
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const welcomeError = useWorkspaceStore((s) => s.welcomeError);
  const space = useActiveSpace();
  const spaces = useSpaces();
  const filled = useProjectsStore((s) => s.ids.some((id) => s.byId[id] && !s.byId[id].hiddenAt && projectSpaceId(s.byId[id], spaces) === space?.id));
  if (space && hasProjects && !filled) return <EmptySpace space={space} />;
  return (
    <section className="flex h-full min-h-0 w-full flex-col overflow-y-auto px-5 py-5">
      <div className="my-auto flex shrink-0 flex-col items-center py-6 text-center">
        <BrandMark home className="size-16" />
        <h1 className="mt-4 text-display font-semibold tracking-tight">{msg("Tovvu")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {hasProjects
            ? sidebarOpen
              ? msg("Select a workspace in the sidebar.")
              : msg("Open the sidebar to select a workspace.")
            : msg("Start a chat or add a project.")}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2.5">
          {!hasProjects && (
            <ProjectlessCreate>
              <Button size="lg">
                <MessageSquarePlus aria-hidden="true" className="size-3.5" />{msg("New chat without a project")}
              </Button>
            </ProjectlessCreate>
          )}
          <Button size="lg" variant={hasProjects ? "default" : "outline"} onClick={() => showAdmission()}>
            <FolderPlus aria-hidden="true" className="size-3.5" />{msg("Add project")}
          </Button>
        </div>
        {welcomeError && <p role="alert" className="mt-2 text-sm text-destructive">{welcomeError}</p>}
      </div>
      {!hasProjects && <Button asChild variant="ghost" size="sm" className="mx-auto shrink-0 text-muted-foreground">
        <a
          href={repositoryUrl}
          target="_blank"
          rel="noreferrer"
        >
          <Star aria-hidden="true" />{msg("Star on GitHub")}</a>
      </Button>}
    </section>
  );
}
