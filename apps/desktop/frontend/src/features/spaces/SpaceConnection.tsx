import { ChevronDown, ExternalLink, KeyRound, Settings2 } from "lucide-react";
import { spaceName, useActiveSpace } from "../../entities/space/model/spaces";
import { SpaceIcon } from "../../entities/space/ui/SpaceIcon";
import { openSpaceSettings } from "../../entities/workspace/model/workspace-actions";
import { SettingsStatus } from "../../pages/settings/ui/SettingsItem";
import { api } from "../../shared/api/client";
import { useTranslate } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { serviceIcons, useConnections, useRejected, type Service } from "./connections";
import { openSpaceDialog } from "./space-dialogs";

export function SpaceConnection({ service }: { service: Service }) {
  const { msg } = useTranslate();
  const space = useActiveSpace();
  const connection = useConnections().of(space, service);
  const rejected = useRejected(space, service);
  if (!space || !connection) return null;
  const Icon = serviceIcons[service];
  const name = spaceName(space);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="toolbar" variant="ghost-muted" className="min-w-0 shrink gap-1.5" aria-label={msg("{{provider}} account of {{space}}: {{host}}", { provider: service, space: name, host: connection.host })}>
          <SpaceIcon space={space} />
          <span className="truncate">{name} · {connection.host}</span>
          {rejected && <span className="size-1.5 shrink-0 rounded-full bg-destructive" />}
          <ChevronDown className="size-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-72 gap-3 p-3 text-xs">
        <div className="flex items-start gap-2.5">
          <span className="space-tile"><Icon className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{connection.host}</p>
            <p className="truncate text-muted-foreground">{connection.login}</p>
          </div>
          <SettingsStatus tone={rejected ? "error" : "connected"}>{rejected ? msg("Token rejected") : msg("Connected")}</SettingsStatus>
        </div>
        <p className="text-muted-foreground">{msg("This account belongs to the space “{{space}}”. Other spaces can use their own.", { space: name })}</p>
        <div className="flex flex-wrap gap-1.5">
          {rejected && connection.id !== "cli" ? (
            <Button size="sm" variant="outline" onClick={() => openSpaceDialog({ kind: "token", spaceId: space.id, service })}><KeyRound />{msg("Update token")}</Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => openSpaceSettings(space.id)}><Settings2 />{msg("Configure")}</Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => void api("terminal/open-link", { text: "https://" + connection.host })}><ExternalLink />{msg("Open {{provider}}", { provider: service })}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
