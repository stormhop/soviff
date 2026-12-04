import { useCallback } from "react";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import type { ShellColumn } from "../../../widgets/app-shell/ui/AppShell";
import { useSettingsColumns } from "./SettingsSections";

export function useSettingsPageColumns(): ShellColumn[] {
  const route = useRouterStore((s) => s.route);
  const active = route.screen === "settings";
  const initialTab =
    route.screen === "settings" ? route.settingsSection : "general";
  const routeProviderId =
    route.screen === "settings" ? route.providerId || "" : "";

  const activeRepo = useWorkspaceStore((s) => s.activeRepo);
  const setToast = useWorkspaceStore((s) => s.setToast);
  const providersQuery = useProvidersQuery(true);
  const { refetch } = providersQuery;
  const reloadProviders = useCallback(
    async () => (await refetch()).data || [],
    [refetch],
  );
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
    providerId: routeProviderId,
    providerError,
    onBack: () => useRouterStore.getState().goBack({ screen: "workspaces" }),
    onReloadProviders: reloadProviders,
    onToast: setToast,
  });
}
