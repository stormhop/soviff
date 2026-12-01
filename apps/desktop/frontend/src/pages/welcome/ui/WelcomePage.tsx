import { useProvidersQuery } from "../../../shared/api/query-client";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useReviewStore } from "../../../entities/diff/model/review-store";
import {
  openProject,
  openSettingsScreen,
  pickProjectFolder,
} from "../../../entities/workspace/model/workspace-actions";
import { useWorkspaceStore } from "../../../entities/workspace/model/workspace-store";
import type { ShellColumn } from "../../../shared/ui/AppShell";
import { buildWelcomeColumn } from "./WelcomeScreen";

export function useWelcomeColumns(): ShellColumn[] {
  const route = useRouterStore((s) => s.route);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const recent = useWorkspaceStore((s) => s.recent);
  const sourceBranch = useWorkspaceStore((s) => s.sourceBranch);
  const welcomePath = useWorkspaceStore((s) => s.welcomePath);
  const initFolder = useWorkspaceStore((s) => s.initFolder);
  const welcomeBusy = useWorkspaceStore((s) => s.welcomeBusy);
  const welcomeError = useWorkspaceStore((s) => s.welcomeError);
  const setWelcomePath = useWorkspaceStore((s) => s.setWelcomePath);
  const setInitFolder = useWorkspaceStore((s) => s.setInitFolder);
  const setWelcomeError = useWorkspaceStore((s) => s.setWelcomeError);
  const snapshot = useReviewStore((s) => s.snapshot);
  const { data: providers, isPending: providersLoading } = useProvidersQuery();

  if (route.screen !== "welcome") return [];

  return [
    buildWelcomeColumn({
      canGoBack: Boolean(activeRepo),
      recent,
      activeRepo,
      activeBranch: sourceBranch || snapshot?.branch,
      activeDirtyCount: snapshot?.files.length || 0,
      providers: providers || [],
      providersLoading,
      path: welcomePath,
      initFolder,
      busy: welcomeBusy,
      error: welcomeError,
      onBack: () => {
        if (!welcomeBusy) useRouterStore.getState().goBack({ screen: "agent" });
      },
      onPick: () => void pickProjectFolder(),
      onChangePath: (v) => {
        setWelcomePath(v);
        setInitFolder("");
        setWelcomeError("");
      },
      onOpenProject: (folder, init) => void openProject(folder, init),
      onOpenProviders: (id) => openSettingsScreen("providers", id),
    }),
  ];
}
