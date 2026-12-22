import { msg } from "../../../shared/i18n/use-translate";
import { FolderPlus, GitBranchPlus, Star } from "lucide-react";
import { nativeWindow } from "../../../app/platform";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { api } from "../../../shared/api/client";
import { runCommand } from "../../../shared/commands";
import { repositoryUrl } from "../../../shared/lib/problem-report";
import { Button } from "../../../shared/ui/button";
import { showAdmission } from "../../onboarding/admission";

export function WelcomeHome() {
  const hasProjects = useProjectsStore((s) => s.ids.length > 0);
  const hasGitProjects = useProjectsStore((s) =>
    Object.values(s.byId).some((project) => project.kind === "git" && !project.pathUnavailable && !project.hiddenAt),
  );
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const welcomeError = useWorkspaceStore((s) => s.welcomeError);
  return (
    <section className="flex h-full min-h-0 w-full flex-col overflow-y-auto px-5 py-5">
      <div className="my-auto flex shrink-0 flex-col items-center py-6 text-center">
        <img src="/soviff.png" alt="" className="size-16 rounded-2xl" />
        <h1 className="mt-4 text-display font-semibold tracking-tight">{msg("Soviff")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {hasProjects
            ? sidebarOpen
              ? msg("Select a workspace in the sidebar.")
              : msg("Open the sidebar to select a workspace.")
            : msg("Add a project to get started.")}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2.5">
          <Button size="lg" onClick={() => showAdmission()}>
            <FolderPlus aria-hidden="true" className="size-3.5" />{msg("Add project")}
          </Button>
          {hasGitProjects && (
            <Button variant="outline" size="lg" onClick={() => runCommand("new-workspace")}>
              <GitBranchPlus aria-hidden="true" className="size-3.5" />{msg("New workspace")}
            </Button>
          )}
        </div>
        {welcomeError && <p role="alert" className="mt-2 text-sm text-destructive">{welcomeError}</p>}
      </div>
      {!hasProjects && <Button asChild variant="ghost" size="sm" className="mx-auto shrink-0 text-muted-foreground">
        <a
          href={repositoryUrl}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => {
            if (!nativeWindow) return;
            event.preventDefault();
            void api("terminal/open-link", { text: repositoryUrl }).catch((error) =>
              useWorkspaceStore.getState().setToast(String(error)),
            );
          }}
        >
          <Star aria-hidden="true" />{msg("Star on GitHub")}</a>
      </Button>}
    </section>
  );
}
