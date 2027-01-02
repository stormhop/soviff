import { BrandMark } from "../../../widgets/app-shell/ui/BrandMark";
import { recentWorkspace } from "../../../widgets/sidebar/ui/WorkspaceChoices";
import {
  Check,
  ChevronDown,
  Folder,
  GitBranch,
  GitBranchPlus,
  FolderPlus,
  History,
  ListChecks,
  Search,
  Sparkles,
  GitCompareArrows,
} from "lucide-react";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { useWorkspacesStore } from "../../../entities/workspace/model/workspaces-store";
import { type Project, type Workspace } from "../../../entities/workspace/model/generated-workspace";
import { useActiveSpace } from "../../../entities/space/model/spaces";
import { taskOf } from "../../../entities/work-task/model/work-tasks";
import { openNewWorkspace } from "../../../shared/commands/new-workspace";
import { msg } from "../../../shared/i18n/use-translate";
import { Button } from "../../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { showAdmission } from "../../onboarding/admission";
import "./home-controls.css";

export function canStartChat(workspace: Workspace, project: Project | undefined) {
  return (
    !!project &&
    !taskOf(workspace) &&
    !project.hiddenAt &&
    !project.pathUnavailable &&
    !workspace.isArchived &&
    !workspace.isSleeping &&
    !workspace.prunable &&
    !workspace.pathUnavailable &&
    workspace.setupState !== "creating"
  );
}

export function ChatContext({ workspaceId }: { workspaceId: string }) {
  const workspace = useWorkspacesStore((state) => state.byId[workspaceId]);
  const project = useProjectsStore((state) => workspace && state.byId[workspace.projectId]);
  if (!project || !workspace) return null;

  return (
    <div className="home-context">
      <BrandMark home className="home-context-logo" />
      <span className="home-context-label">
        <span className="truncate">{project.displayName}</span>
      </span>
      {project.kind === "git" && (
        <>
          <span className="home-context-separator">/</span>
          <span className="home-context-label home-context-workspace">
            <GitBranch size={15} />
            <span className="truncate">{workspace.branch || workspace.displayName}</span>
          </span>
        </>
      )}
    </div>
  );
}

export function HomeContext({
  workspaceId,
  onSelect,
}: {
  workspaceId: string;
  onSelect: (workspaceId: string) => void;
}) {
  const projectIds = useProjectsStore((state) => state.ids);
  const projects = useProjectsStore((state) => state.byId);
  const allWorkspaces = useWorkspacesStore((state) => state.byId);
  const idsByProject = useWorkspacesStore((state) => state.idsByProject);
  const space = useActiveSpace();
  const workspace = allWorkspaces[workspaceId];
  const project = workspace ? projects[workspace.projectId] : undefined;
  if (!project || !workspace) return null;
  const available = (id: string) =>
    (idsByProject[id] ?? []).map((key) => allWorkspaces[key]).filter((w) => w && canStartChat(w, projects[id]));
  const workspaces = available(project.id);
  const workspaceLabel =
    workspace.kind === "folder" ? workspace.displayName : workspace.branch || workspace.displayName;
  return (
    <div className="home-context" aria-label={msg("Home project and workspace")}>
      <ProjectBadge project={project} sidebar className="home-context-badge" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="home-context-trigger" aria-label={msg("Choose project for new chat")}>
            <span className="truncate">{project.displayName}</span>
            <ChevronDown size={13} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="[--menu-min-width:13rem]">
          {projectIds.map((id) => {
            const item = projects[id];
            if (space && id !== project.id && item?.spaceId !== space.id) return null;
            const target = recentWorkspace(available(id), workspaceId);
            if (!target) return null;
            return (
              <DropdownMenuItem key={id} onSelect={() => onSelect(target.id)}>
                <ProjectBadge project={item} compact />
                <span className="flex-1 truncate">{item.displayName}</span>
                {item.id === project.id && <Check />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {(project.kind === "git" || workspaces.length > 1) && (
        <>
          <span className="home-context-separator">/</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="home-context-trigger home-context-workspace"
                aria-label={msg("Choose workspace for new chat")}
              >
                {workspace.kind === "folder" ? <Folder size={15} /> : <GitBranch size={15} />}
                <span className="truncate">{workspaceLabel}</span>
                <ChevronDown size={13} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="[--menu-min-width:13rem]">
              {workspaces.map((item) => (
                <DropdownMenuItem key={item.id} onSelect={() => onSelect(item.id)}>
                  {item.kind === "folder" ? <Folder /> : <GitBranch />}
                  <span className="flex-1 truncate">
                    {item.kind === "folder" ? item.displayName : item.branch || item.displayName}
                  </span>
                  {item.id === workspace.id && <Check />}
                </DropdownMenuItem>
              ))}
              {project.kind === "git" && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => openNewWorkspace(project.id)}>
                    <GitBranchPlus />
                    {msg("New worktree…")}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  );
}

export function HomeActions({ workspaceId, onPrompt }: { workspaceId: string; onPrompt: (text: string) => void }) {
  const workspace = useWorkspacesStore((state) => state.byId[workspaceId]);
  const project = useProjectsStore((state) => (workspace ? state.byId[workspace.projectId] : undefined));
  const main = useWorkspacesStore(
    (state) =>
      workspace &&
      Object.values(state.byId).find(
        (item) => item.projectId === workspace.projectId && item.isMain && !item.isArchived,
      ),
  );
  if (!workspace || !project || project.task) return null;
  const actions =
    workspace.kind === "folder" || project.kind !== "git"
      ? [
          {
            Icon: Sparkles,
            title: msg("Summarize this project"),
            prompt: msg("Explain the project structure and its main entry points."),
          },
          { Icon: Search, title: msg("Find relevant files"), prompt: msg("Find the files relevant to this task.") },
        ]
      : [
          {
            Icon: GitCompareArrows,
            title: msg("Review changes"),
            prompt: msg("Review the current changes for potential regressions."),
          },
          { Icon: ListChecks, title: msg("Find tests"), prompt: msg("Which tests cover the changed files?") },
          !workspace.isMain && main?.branch && main.branch !== workspace.branch
            ? {
                Icon: GitBranch,
                title: msg("Compare with {{branch}}", { branch: main.branch }),
                prompt: msg("Compare this branch with {{branch}} and summarize the differences.", {
                  branch: main.branch,
                }),
              }
            : {
                Icon: History,
                title: msg("Recent commits"),
                prompt: msg("Summarize the latest commits on this branch."),
              },
        ];
  return (
    <div className="home-actions" aria-label={msg("Suggested prompts")}>
      {actions.map(({ Icon, title, prompt }) => (
        <Button key={title} type="button" variant="outline" size="sm" onClick={() => onPrompt(prompt)}>
          <Icon aria-hidden="true" />
          <span className="truncate">{title}</span>
        </Button>
      ))}
    </div>
  );
}

export function HomeFooter() {
  return (
    <div className="home-footer">
      <Button type="button" variant="ghost" size="sm" onClick={() => showAdmission()}>
        <FolderPlus />
        {msg("Add project")}
      </Button>
    </div>
  );
}
