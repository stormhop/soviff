import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download } from "lucide-react";
import { useSettingsStore } from "../../../../entities/settings/model/settings-store";
import { api } from "../../../../shared/api/client";
import { msg } from "../../../../shared/i18n/use-translate";
import { Button } from "../../../../shared/ui/button";
import { Switch } from "../../../../shared/ui/switch";

type Coverage = Record<string, string>;
const key = ["jira-skill"];

export function JiraAgentAccess() {
  const client = useQueryClient();
  const writes = useSettingsStore((s) => s.settings.agentJiraWrites);
  const update = useSettingsStore((s) => s.updateSettings);
  const coverage = useQuery({ queryKey: key, queryFn: ({ signal }) => api<Coverage>("jira-skill/coverage", {}, signal) });
  const install = useMutation({
    mutationFn: () => api<Coverage>("jira-skill/install"),
    onSuccess: (value) => client.setQueryData(key, value),
  });
  const states = Object.values(coverage.data ?? {});
  const ready = states.length > 0 && states.every((state) => state === "Ready");
  return (
    <div className="grid gap-3 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-52">
          <p className="text-sm font-medium">{msg("Jira for agents")}</p>
          <p className="text-xs text-muted-foreground">
            {msg("Adds a skill to Codex and Claude Code so they can find and read issues from a chat.")}
          </p>
        </div>
        {ready ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <Check className="size-4" />
            {msg("Installed")}
          </span>
        ) : (
          <Button size="sm" variant="outline" disabled={!coverage.data || install.isPending} onClick={() => install.mutate()}>
            <Download />
            {msg("Install Jira skill")}
          </Button>
        )}
      </div>
      {install.error && <p role="alert" className="text-xs text-destructive">{String(install.error)}</p>}
      <label className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">{msg("Agents can change Jira issues")}</span>
          <span className="block text-xs text-muted-foreground">
            {msg("Allows comments, status changes and new issues. Reading is always available.")}
          </span>
        </span>
        <Switch
          checked={writes}
          aria-label={msg("Agents can change Jira issues")}
          onCheckedChange={(checked) => void update({ agentJiraWrites: checked })}
        />
      </label>
    </div>
  );
}
