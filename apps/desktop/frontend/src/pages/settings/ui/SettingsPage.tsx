import { useCallback } from "react";
import { useProvidersQuery } from "../../../shared/api/query-client";
import { useRouterStore } from "../../../shared/router/hash-router";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { SettingsSections } from "./SettingsSections";

export default function SettingsPage() {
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

  if (!active) return null;
  return (
    <SettingsSections
      initialTab={initialTab}
      repo={activeRepo}
      providers={providers}
      providersLoading={providersQuery.isPending}
      providerId={routeProviderId}
      providerError={providerError}
      onBack={() => useRouterStore.getState().goBack({ screen: "workspaces" })}
      onReloadProviders={reloadProviders}
      onToast={setToast}
    />
  );
}
