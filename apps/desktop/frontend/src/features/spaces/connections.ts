import { useMemo, type ComponentType } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { Github } from "lucide-react";
import { create } from "zustand";
import type { Space } from "../../entities/session/model/generated";
import { cliAccount, pausedAccount } from "../../entities/space/model/spaces";
import { GitLabIcon } from "../../pages/settings/ui/integrations/GitLabIcon";
import { JiraIcon } from "../../pages/settings/ui/integrations/JiraIcon";
import type { IntegrationCLIStatus, JiraConnectionStatus } from "../../pages/settings/ui/integrations/types";
import { api } from "../../shared/api/client";
import { taskSources, type TaskSource } from "../../shared/router/hash-router";

export type Service = TaskSource;
export const services = taskSources;
export const serviceIcons: Record<Service, ComponentType<{ className?: string }>> = { Jira: JiraIcon, GitLab: GitLabIcon, GitHub: Github };

export type HostedAccountList = {
  gitLabCLIHost?: string;
  id?: string;
  accounts: { id: string; host: string; login: string; provider: string }[];
};
export type Connection = { id: string; service: Service; host: string; login: string };

export const accountsKey = ["integration-accounts"];
export const jiraKey = ["jira-connection-status"];

export function useHostedAccounts() {
  return useQuery({
    queryKey: accountsKey,
    queryFn: ({ signal }) => api<HostedAccountList>("integrations/accounts", {}, signal),
    staleTime: 60_000,
  });
}

export function useJiraSites() {
  return useQuery({
    queryKey: jiraKey,
    queryFn: ({ signal }) => api<JiraConnectionStatus>("integrations/jira/status", {}, signal),
    staleTime: 60_000,
  });
}

export function useCLIStatus(service: Service, enabled: boolean) {
  return useQuery({
    queryKey: ["integration-cli", service.toLowerCase()],
    queryFn: ({ signal }) => api<IntegrationCLIStatus>("integrations/cli-status", { provider: service.toLowerCase() }, signal),
    enabled: enabled && service !== "Jira",
    staleTime: 30_000,
    retry: false,
  });
}

export function connectionsOf(hosted?: HostedAccountList, jira?: JiraConnectionStatus): Connection[] {
  return [
    ...(jira?.sites ?? []).map((site) => ({
      id: site.id,
      service: "Jira" as const,
      host: site.siteUrl.replace(/^https?:\/\//, ""),
      login: site.email || site.displayName.split(" · ").slice(1).join(" · "),
    })),
    ...(hosted?.accounts ?? []).map((item) => ({ id: item.id, service: item.provider as Service, host: item.host, login: item.login })),
    { id: cliAccount, service: "GitLab", host: hosted?.gitLabCLIHost || "gitlab.com", login: "glab" },
    { id: cliAccount, service: "GitHub", host: "github.com", login: "gh" },
  ];
}

export function useConnections() {
  const hosted = useHostedAccounts().data;
  const jira = useJiraSites().data;
  return useMemo(() => {
    const all = connectionsOf(hosted, jira);
    return {
      all,
      of: (space: Space | undefined, service: Service) => {
        const id = space?.accounts?.[service];
        return id ? all.find((item) => item.service === service && item.id === id) : undefined;
      },
      paused: (space: Space | undefined, service: Service) => {
        const id = pausedAccount(space, service);
        return id ? all.find((item) => item.service === service && item.id === id) : undefined;
      },
    };
  }, [hosted, jira]);
}

const healthKey = (service: Service, id: string) => service + ":" + (id || cliAccount);
export const useAccountHealth = create<{ rejected: Record<string, boolean>; accepted: Record<string, number> }>(() => ({ rejected: {}, accepted: {} }));

export function reportAccount(service: Service, id: string, error: unknown, at = Date.now()) {
  const key = healthKey(service, id);
  const { rejected, accepted } = useAccountHealth.getState();
  const refused = (error as { code?: string } | null)?.code === "unauthorized";
  if (error && (!refused || at <= (accepted[key] ?? 0))) return;
  if (!!rejected[key] === refused) return;
  useAccountHealth.setState({
    rejected: { ...rejected, [key]: refused },
    accepted: refused ? accepted : { ...accepted, [key]: at },
  });
}

export function useRejected(space: Space | undefined, service: Service) {
  const id = space?.accounts?.[service];
  return useAccountHealth((s) => !!id && !!s.rejected[healthKey(service, id)]);
}

const accountQueries = /^(hosted-|tasks$|task-comments|review-inbox|jira-|integration-|project-hosts)/;

export async function refreshAccounts(client: QueryClient) {
  const filter = { predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => accountQueries.test(String(queryKey[0])) };
  await client.cancelQueries(filter);
  await client.invalidateQueries(filter);
}
