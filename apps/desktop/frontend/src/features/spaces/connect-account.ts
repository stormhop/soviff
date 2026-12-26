import type { QueryClient } from "@tanstack/react-query";
import { changeSpace } from "../../entities/space/model/spaces";
import type { JiraActionResult } from "../../pages/settings/ui/integrations/types";
import { api } from "../../shared/api/client";
import { msg } from "../../shared/i18n/use-translate";
import { accountsKey, refreshAccounts, reportAccount, type HostedAccountList, type Service } from "./connections";

export type JiraMethod = "cloud" | "pat" | "basic";
export type Credentials = { site: string; email: string; token: string; method: JiraMethod };

export async function saveAccount(client: QueryClient, service: Service, form: Credentials, id = "") {
  const account = { site: form.site.trim(), token: form.token.trim() };
  if (service === "Jira") {
    const result = await api<JiraActionResult>("integrations/jira/connect", {
      id,
      account: {
        ...account,
        email: form.method === "pat" ? "" : form.email.trim(),
        authType: form.method === "cloud" ? "cloud" : "server",
      },
    });
    if (!result.ok || !result.status?.id) throw new Error(result.error || msg("Connection failed"));
    reportAccount(service, result.status.id, null);
    return result.status.id;
  }
  const result = await api<HostedAccountList>("integrations/accounts", { provider: service, action: "connect", id, account });
  client.setQueryData(accountsKey, result);
  if (!result.id) throw new Error(msg("Connection failed"));
  reportAccount(service, result.id, null);
  return result.id;
}

export async function attachAccount(client: QueryClient, spaceId: string, service: Service, id: string) {
  await changeSpace(spaceId, (space) => ({ accounts: { ...space.accounts, [service]: id } }));
  await refreshAccounts(client);
}

export async function switchService(client: QueryClient, spaceId: string, service: Service, on: boolean) {
  await changeSpace(spaceId, (space) => {
    const [from, to] = on ? [space.pausedAccounts, space.accounts] : [space.accounts, space.pausedAccounts];
    const { [service]: id, ...rest } = from ?? {};
    if (!id) return {};
    const next = { ...to, [service]: id };
    return on ? { accounts: next, pausedAccounts: rest } : { accounts: rest, pausedAccounts: next };
  });
  await refreshAccounts(client);
}
