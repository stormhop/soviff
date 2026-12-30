import { ChevronDown, Check, ExternalLink, Plus } from "lucide-react";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Space } from "../../../../entities/session/model/generated";
import { changeSpace, cliAccount, spaceName, useSpaces } from "../../../../entities/space/model/spaces";
import { attachAccount, switchService } from "../../../../features/spaces/connect-account";
import { serviceIcons, services, useConnections, useRejected, type Service } from "../../../../features/spaces/connections";
import { openSpaceDialog } from "../../../../features/spaces/space-dialogs";
import { reportError } from "../../../../shared/api/activity";
import { api } from "../../../../shared/api/client";
import { msg } from "../../../../shared/i18n/use-translate";
import { Button } from "../../../../shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../../../../shared/ui/dropdown-menu";
import { Switch } from "../../../../shared/ui/switch";
import { SettingsItem } from "../SettingsItem";

const purpose: Record<Service, () => string> = {
  Jira: () => msg("Issues, boards and time tracking"),
  GitLab: () => msg("Merge requests, reviews and pipelines"),
  GitHub: () => msg("Pull requests, reviews and checks"),
};
const writes: Record<Service, () => string> = {
  Jira: () => msg("Agents can change issues"),
  GitLab: () => msg("Agents can reply in reviews and create MRs"),
  GitHub: () => msg("Agents can reply in reviews and create PRs"),
};

function ServiceRow({ space, service, compact }: { space: Space; service: Service; compact?: boolean }) {
  const client = useQueryClient();
  const spaces = useSpaces();
  const { all, of, paused } = useConnections();
  const [busy, setBusy] = useState(false);
  const active = of(space, service);
  const connection = active ?? paused(space, service);
  const rejected = useRejected(space, service);
  const Icon = serviceIcons[service];
  const connect = () => openSpaceDialog({ kind: "connect", spaceId: space.id, service });
  const shared = connection ? spaces.filter((item) => item.id !== space.id && item.accounts?.[service] === connection.id).map(spaceName) : [];
  const cli = connection?.id === cliAccount;
  const events = useQuery({
    queryKey: ["integration-events", space.id],
    queryFn: ({ signal }) => api<Partial<Record<Service, string>>>("integrations/events-status", { spaceId: space.id }, signal),
    enabled: !compact,
  }).data?.[service];
  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  const flag = (key: "agentWrites" | "mutedEvents", value: boolean) =>
    void changeSpace(space.id, (current) => ({ [key]: { ...current[key], [service]: value } })).catch(reportError);
  const use = msg("Use {{provider}} in this space", { provider: service });
  return (
    <SettingsItem
      settingsSectionId={service.toLowerCase()}
      icon={<Icon className="size-5" />}
      name={service}
      description={connection ? [connection.host, cli ? msg("sign-in from {{command}}", { command: connection.login }) : connection.login].filter(Boolean).join(" · ") : purpose[service]()}
      statusTone="error"
      statusLabel={active && rejected ? msg("Token rejected") : undefined}
      actions={
        <>
          {!connection ? (
            <Button size="sm" variant="outline" aria-label={msg("Connect {{provider}}", { provider: service })} onClick={connect}>{msg("Connect")}</Button>
          ) : active && rejected && !cli ? (
            <Button size="sm" variant="outline" onClick={() => openSpaceDialog({ kind: "token", spaceId: space.id, service })}>{msg("Update token")}</Button>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" disabled={busy} aria-label={msg("Change the {{provider}} account", { provider: service })}>{msg("Change")}<ChevronDown /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {all.filter((item) => item.service === service && (item.id !== cliAccount || cli)).map((item) => (
                  <DropdownMenuItem key={item.id} onSelect={() => { if (item.id !== connection.id) void run(() => attachAccount(client, space.id, service, item.id)); }}>
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate">{item.host}</span>
                      <span className="truncate text-xs text-muted-foreground">{item.login}</span>
                    </span>
                    {item.id === connection.id && <Check />}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                {!cli && <DropdownMenuItem onSelect={() => openSpaceDialog({ kind: "token", spaceId: space.id, service })}>{msg("Update token…")}</DropdownMenuItem>}
                <DropdownMenuItem onSelect={connect}><Plus />{msg("Another account…")}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void api("terminal/open-link", { text: "https://" + connection.host }).catch(reportError)}>
                  <ExternalLink />{msg("Open {{provider}}", { provider: service })}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openSpaceDialog({ kind: "disconnect", spaceId: space.id, service })}>
                  <span className="text-destructive">{msg("Disconnect from the space…")}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {connection && (
            <Switch checked={!!active} disabled={busy} aria-label={use} onCheckedChange={(on) => void run(() => switchService(client, space.id, service, on))} />
          )}
        </>
      }
    >
      {active && !compact && (
        <div className="mt-2 grid gap-1.5 pl-8 text-xs text-muted-foreground">
          {shared.length > 0 && <p>{msg("Same account: {{spaces}}", { spaces: shared.join(", ") })}</p>}
          <label className="flex items-center justify-between gap-3">
            {writes[service]()}
            <Switch checked={!!space.agentWrites?.[service]} aria-label={writes[service]()} onCheckedChange={(allowed) => flag("agentWrites", allowed)} />
          </label>
          <label className="flex items-center justify-between gap-3">
            <span>
              {msg("Show events in Activity inbox")}
              {events && !space.mutedEvents?.[service] && <span role="alert" className="block text-destructive [overflow-wrap:anywhere]">{msg(events)}</span>}
            </span>
            <Switch checked={!space.mutedEvents?.[service]} aria-label={msg("Show events in Activity inbox")} onCheckedChange={(shown) => flag("mutedEvents", !shown)} />
          </label>
        </div>
      )}
    </SettingsItem>
  );
}

export function SpaceServices({ space, compact }: { space: Space; compact?: boolean }) {
  return (
    <div className="divide-y divide-border">
      {services.map((service) => <ServiceRow key={service} space={space} service={service} compact={compact} />)}
    </div>
  );
}
