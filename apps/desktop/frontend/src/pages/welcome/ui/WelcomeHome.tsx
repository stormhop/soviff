import { msg } from "../../../shared/i18n/use-translate";
import { FolderPlus, GitBranchPlus, MessageSquarePlus, Search, Star } from "lucide-react";
import { nativeWindow, osPlatform } from "../../../app/platform";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { api } from "../../../shared/api/client";
import { formatShortcut, getCommandShortcut, runCommand } from "../../../shared/commands";
import { Button } from "../../../shared/ui/button";
import { showAdmission } from "../../onboarding/admission";

const repositoryUrl = "https://github.com/stormhop/soviff";

export function WelcomeHome({ onQuickActions }: { onQuickActions?: () => void }) {
  const hasProjects = useProjectsStore((s) => s.ids.length > 0);
  const hasGitProjects = useProjectsStore((s) =>
    Object.values(s.byId).some((project) => project.kind === "git"),
  );
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const welcomeError = useWorkspaceStore((s) => s.welcomeError);
  const shortcuts = useSettingsStore((s) => s.settings.shortcutOverrides);
  const commands = [
    ...(onQuickActions ? [["new-thread", "New chat"]] : []),
    hasGitProjects ? ["new-workspace", "New workspace"] : ["open-project", "Open a project folder"],
    ...(hasProjects
      ? sidebarOpen
        ? [
            ["previous-workspace", "Select previous workspace"],
            ["next-workspace", "Select next workspace"],
          ]
        : [["toggle-sidebar", "Open the sidebar"]]
      : []),
  ].flatMap(([id, label]) => {
    const keys = id in shortcuts ? shortcuts[id][0] : getCommandShortcut(id);
    return keys?.length ? [{ id, label, keys }] : [];
  });

  return (
    <section className="flex h-full min-h-0 w-full flex-col overflow-y-auto px-5 py-5">
      <div className="my-auto flex shrink-0 flex-col items-center py-6 text-center">
        <img src="/soviff.png" alt="" className="size-18 rounded-2xl shadow-lg" />
        <h1 className="mt-4 text-4xl font-semibold tracking-tight">{msg("Soviff")}</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {onQuickActions
            ? msg("Start a chat or open a tab in this workspace.")
            : hasProjects
            ? sidebarOpen
              ? msg("Select a workspace in the sidebar.")
              : msg("Open the sidebar to select a workspace.")
            : msg("Add a project to get started.")}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {onQuickActions ? (
            <Button onClick={() => runCommand("new-thread")}>
              <MessageSquarePlus aria-hidden="true" />{msg("New chat")}
            </Button>
          ) : hasGitProjects ? (
            <Button onClick={() => runCommand("new-workspace")}>
              <GitBranchPlus aria-hidden="true" />{msg("New workspace")}
            </Button>
          ) : null}
          {!onQuickActions && (
            <Button variant={hasGitProjects ? "outline" : "default"} onClick={() => showAdmission()}>
              <FolderPlus aria-hidden="true" />{msg("Add project")}
            </Button>
          )}
        </div>
        {onQuickActions && (
          <Button variant="ghost" size="sm" className="mt-2 text-muted-foreground" onClick={onQuickActions}>
            <Search aria-hidden="true" />{msg("Quick actions")}<kbd aria-hidden="true" className="rounded border border-border px-1 text-xs">/</kbd>
          </Button>
        )}
        {welcomeError && <p role="alert" className="mt-3 text-sm text-destructive">{welcomeError}</p>}
        {commands.length > 0 && (
          <dl className="mt-8 grid w-full max-w-md grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2.5 text-left text-sm text-muted-foreground">
            {commands.map(({ id, label, keys }) => (
              <div key={id} className="contents">
                <dt>{msg(label)}</dt>
                <dd className="flex justify-end gap-1">
                  {keys.map((key) => (
                    <kbd key={key} className="min-w-6 rounded-md border border-border bg-muted/40 px-1 text-center font-sans text-xs leading-5">
                      {formatShortcut([key], osPlatform)}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        )}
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
