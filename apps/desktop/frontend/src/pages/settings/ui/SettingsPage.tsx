import { useCallback } from "react";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { runCommand } from "../../../shared/commands";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useProviderInAgent } from "../../../entities/workspace/model/workspace-actions";
import { useWorkspaceStore } from "../../../entities/workspace/model/workspace-store";
import type { ShellColumn } from "../../../shared/ui/AppShell";
import { useSettingsColumns } from "./SettingsScreen";

export function useSettingsPageColumns(): ShellColumn[] {
  const route = useRouterStore((s) => s.route);
  const active = route.screen === "settings";
  const initialTab = route.screen === "settings" ? route.tab : "providers";
  const routeProviderId = route.screen === "settings" ? route.providerId || "" : "";

  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const setToast = useWorkspaceStore((s) => s.setToast);
  const providersQuery = useProvidersQuery();
  const { refetch } = providersQuery;
  const reloadProviders = useCallback(async () => (await refetch()).data || [], [refetch]);
  const providers = providersQuery.data || [];
  const providerError =
    providersQuery.isError && providersQuery.error
      ? providersQuery.error instanceof Error
        ? providersQuery.error.message
        : String(providersQuery.error)
      : "";

  return useSettingsColumns({
    active,
    initialTab,
    repo: activeRepo,
    providers,
    providersLoading: providersQuery.isPending,
    providerId: routeProviderId || settings.provider,
    providerError,
    uiPrefs: {
      themeMode: settings.themeMode,
      frameMode: settings.frameMode,
      wrapLines: settings.wrapLines,
      codeFontSize: settings.codeFontSize,
      pushAfter: settings.pushAfter,
      collapseViewed: settings.collapseViewed,
      notifyApproval: settings.notifyApproval,
      notifyDone: settings.notifyDone,
      defaultEditor: settings.defaultEditor,
    },
    layout: settings.reviewLayout,
    onBack: () => useRouterStore.getState().goBack({ screen: "agent" }),
    onOpenPalette: () => void runCommand("command-palette"),
    onUpdatePrefs: (patch) => void updateSettings(patch),
    onSetLayout: (reviewLayout) => void updateSettings({ reviewLayout }),
    onReloadProviders: reloadProviders,
    onUseProvider: useProviderInAgent,
    onToast: setToast,
  });
}
