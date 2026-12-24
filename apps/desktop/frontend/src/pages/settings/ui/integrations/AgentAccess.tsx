import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useSettingsStore } from "../../../../entities/settings/model/settings-store";
import { api } from "../../../../shared/api/client";
import { msg } from "../../../../shared/i18n/use-translate";
import { Button } from "../../../../shared/ui/button";
import { Switch } from "../../../../shared/ui/switch";
import { SettingsStatus } from "../SettingsItem";

type Coverage = Record<string, string>;
type Service = "GitHub" | "GitLab" | "Jira";
const writeSetting = { GitHub: "agentGitHubWrites", GitLab: "agentGitLabWrites", Jira: "agentJiraWrites" } as const;

export function AgentAccess({ service }: { service: Service }) {
  const route = service.toLowerCase() + "-skill";
  const key = [route];
  const setting = writeSetting[service];
  const client = useQueryClient();
  const writes = useSettingsStore((s) => s.settings[setting]);
  const update = useSettingsStore((s) => s.updateSettings);
  const coverage = useQuery({ queryKey: key, queryFn: ({ signal }) => api<Coverage>(route + "/coverage", {}, signal) });
  const install = useMutation({
    mutationFn: () => api<Coverage>(route + "/install"),
    onSuccess: (value) => client.setQueryData(key, value),
  });
  const states = Object.values(coverage.data ?? {});
  const ready = states.length > 0 && states.every((state) => state === "Ready");
  const writesLabel = service === "Jira" ? msg("Agents can change Jira issues") : msg("Agents can change {{service}}", { service });
  return (
    <div className="grid gap-3 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-52">
          <p className="text-sm font-medium">{msg("{{service}} for agents", { service })}</p>
          <p className="text-xs text-muted-foreground">
            {service === "Jira"
              ? msg("Adds a skill to Codex and Claude Code so they can find and read issues from a chat.")
              : msg("Adds a skill to Codex and Claude Code so they can read issues, reviews and failed checks from a chat. Agents never see your token.")}
          </p>
        </div>
        {ready ? (
          <SettingsStatus tone="connected">{msg("Installed")}</SettingsStatus>
        ) : (
          <Button size="sm" variant="outline" disabled={!coverage.data || install.isPending} onClick={() => install.mutate()}>
            <Download />
            {msg("Install {{service}} skill", { service })}
          </Button>
        )}
      </div>
      {install.error && <p role="alert" className="text-xs text-destructive">{String(install.error)}</p>}
      <label className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">{writesLabel}</span>
          <span className="block text-xs text-muted-foreground">
            {service === "Jira"
              ? msg("Allows comments, status changes and new issues. Reading is always available.")
              : msg("Allows comments, replies in reviews, new issues and new pull or merge requests in the repository of the chat. Reading is always available.")}
          </span>
        </span>
        <Switch
          checked={writes}
          aria-label={writesLabel}
          onCheckedChange={(checked) => void update({ [setting]: checked })}
        />
      </label>
    </div>
  );
}
