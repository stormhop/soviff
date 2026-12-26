import { api } from "../../../../shared/api/client";
import { queryClient } from "../../../../shared/api/query-client";
import { jiraKey } from "../../../../features/spaces/connections";
import type { IntegrationCLIStatus, JiraConnectionStatus } from "./types";

type IntegrationsStatusPayload = {
  github: IntegrationCLIStatus;
  gitlab: IntegrationCLIStatus;
  jira: JiraConnectionStatus;
};

let inflight: Promise<void> | null = null;

export function prefetchIntegrationsStatus(): Promise<void> {
  if (inflight) return inflight;
  inflight = api<IntegrationsStatusPayload>("integrations/status")
    .then((status) => {
      queryClient.setQueryData(["integration-cli", "github"], status.github);
      queryClient.setQueryData(["integration-cli", "gitlab"], status.gitlab);
      queryClient.setQueryData(jiraKey, status.jira);
    })
    .catch(() => undefined)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
