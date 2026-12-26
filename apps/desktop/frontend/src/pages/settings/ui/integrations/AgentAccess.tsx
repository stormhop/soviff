import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { serviceIcons, services, type Service } from "../../../../features/spaces/connections";
import { api } from "../../../../shared/api/client";
import { msg } from "../../../../shared/i18n/use-translate";
import { Button } from "../../../../shared/ui/button";
import { SettingsGroup } from "../SettingsGroup";
import { SettingsItem } from "../SettingsItem";

type Coverage = Record<string, string>;

function ServiceSkill({ service }: { service: Service }) {
  const route = service.toLowerCase() + "-skill";
  const key = [route];
  const client = useQueryClient();
  const coverage = useQuery({ queryKey: key, queryFn: ({ signal }) => api<Coverage>(route + "/coverage", {}, signal) });
  const install = useMutation({
    mutationFn: () => api<Coverage>(route + "/install"),
    onSuccess: (value) => client.setQueryData(key, value),
  });
  const states = Object.values(coverage.data ?? {});
  const ready = states.length > 0 && states.every((state) => state === "Ready");
  const Icon = serviceIcons[service];
  return (
    <SettingsItem
      icon={<Icon className="size-5" />}
      name={msg("{{service}} for agents", { service })}
      description={
        service === "Jira"
          ? msg("Adds a skill to Codex and Claude Code so they can find and read issues from a chat.")
          : msg("Adds a skill to Codex and Claude Code so they can read issues, reviews and failed checks from a chat. Agents never see your token.")
      }
      statusTone="connected"
      statusLabel={ready ? msg("Installed") : undefined}
      actions={
        ready ? undefined : (
          <Button size="sm" variant="outline" disabled={!coverage.data || install.isPending} onClick={() => install.mutate()}>
            <Download />
            {msg("Install {{service}} skill", { service })}
          </Button>
        )
      }
    >
      {install.error && <p role="alert" className="text-xs text-destructive">{String(install.error)}</p>}
    </SettingsItem>
  );
}

export function AgentAccess() {
  return (
    <SettingsGroup title={msg("Services")} description={msg("A chat uses the accounts of its space. Allow changes on the page of the space.")}>
      <div className="divide-y divide-border">{services.map((service) => <ServiceSkill key={service} service={service} />)}</div>
    </SettingsGroup>
  );
}
