import { RefreshButton } from "@/components/ui/refresh-icon";
import { msg } from "../../../shared/i18n/use-translate";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Download, Workflow } from "lucide-react";
import { api } from "../../../shared/api/client";
import { copyText } from "../../../shared/lib/clipboard";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../../../shared/ui/dialog";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsItem, SettingsItemDetails, SettingsStatus, settingsSubrow } from "./SettingsItem";

const skill = "soviff-orchestration";
const examples = [
  {
    get title() { return msg("Split independent changes"); },
    prompt: `/${skill} Split the documentation and unit tests into independent tasks. Review both changes before combining them.`,
  },
  {
    get title() { return msg("Run the checks in parallel"); },
    prompt: `/${skill} Have one worker check the frontend tests and another check the Go tests. Summarize the results.`,
  },
  {
    get title() { return msg("Hand off to another workspace"); },
    prompt: `/${skill} Have a worker review the changes in a separate worktree and report findings here.`,
  },
];
const agents = [
  { id: "codex", name: "Codex" },
  { id: "claude", name: "Claude" },
] as const;

export function OrchestrationCoverage({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const key = ["orchestration-coverage"];
  const [dialog, setDialog] = useState(false);
  const [copied, setCopied] = useState("");
  const [copyError, setCopyError] = useState("");
  const coverage = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      api<Record<string, string>>("orchestration/coverage", {}, signal),
  });
  const install = useMutation({
    mutationFn: () => api<Record<string, string>>("orchestration/install"),
    onSuccess: (value) => {
      client.setQueryData(key, value);
      setDialog(false);
    },
    onError: () => {
      void coverage.refetch();
    },
  });
  const installed = agents.every(({ id }) => coverage.data?.[id] === "Ready");
  const conflict = agents.some(
    ({ id }) => coverage.data?.[id] === "Custom skill",
  );
  async function copy(value: string) {
    setCopyError("");
    try {
      await copyText(value);
      setCopied(value);
    } catch (error) {
      setCopyError((error as Error).message);
    }
  }
  return (
    <>
      <SettingsGroup id="orchestration-skill" title={msg("Orchestration skill")}>
        <SettingsItem
          icon={<Workflow className="size-5" />}
          name={skill}
          description={msg("Gives agents the instructions for coordinating workers, handing off work and collecting results.")}
          statusLabel={installed ? msg("Installed") : undefined}
          statusTone="connected"
          actions={
            <>
              <RefreshButton
                size="icon-sm"
                variant="ghost"
                aria-label={msg("Refresh agent coverage")}
                pending={coverage.isFetching}
                onRefresh={() => coverage.refetch()}
              />
              {!installed && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!coverage.data || conflict || install.isPending}
                  onClick={() => {
                    install.reset();
                    setDialog(true);
                  }}
                >
                  <Download />{msg(" Install orchestration skill")}</Button>
              )}
            </>
          }
        >
          <SettingsItemDetails>
            <div id="agent-coverage" role="group" aria-label={msg("Agent coverage")}>
              {agents.map(({ id, name }) => {
                const state = coverage.data?.[id];
                return (
                  <div key={id} className={settingsSubrow}>
                    <AgentIcon agent={id} className="size-4" />
                    <span className="flex-1 text-xs">{name}</span>
                    <SettingsStatus tone={state === "Ready" ? "connected" : state === "Custom skill" ? "attention" : "neutral"}>
                      {(state && msg(state)) ||
                        (coverage.isError ? msg("Unavailable") : msg("Checking…"))}
                    </SettingsStatus>
                  </div>
                );
              })}
              <div className={settingsSubrow}>
                <AgentIcon agent="antigravity" className="size-4" />
                <span className="flex-1 text-xs">{msg("Antigravity")}</span>
                <SettingsStatus tone="connected">{msg("Orchestration guide is included with the Soviff CLI.")}</SettingsStatus>
              </div>
            </div>
            {conflict && (
              <p role="status" className="text-xs text-muted-foreground">{msg("A custom skill already uses this name in one of the active profiles.")}</p>
            )}
            {coverage.error && <p role="alert">{coverage.error.message}</p>}
          </SettingsItemDetails>
        </SettingsItem>
      </SettingsGroup>
      {children}
      <SettingsGroup id="how-to-use-it" title={msg("How to use it")}>
          <p className="py-3 text-xs text-muted-foreground">{msg("Start a request with ")}<code>/{skill}</code>{msg(" in a Codex, Claude, or Antigravity chat. Antigravity loads the guide from the Soviff CLI.")}</p>
          {examples.map(({ title, prompt }) => (
            <div
              key={title}
              className="flex items-center justify-between gap-4 py-2.5"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="settings-label">{title}</p>
                <p className="settings-detail text-muted-foreground">
                  {prompt}
                </p>
              </div>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={msg("Copy example: {{v0}}", { v0: title })}
                onClick={() => void copy(prompt)}
              >
                {copied === prompt ? <Check /> : <Copy />}
              </Button>
            </div>
          ))}
          {copyError && (
            <p role="alert" className="text-xs text-destructive">
              {copyError}
            </p>
          )}
      </SettingsGroup>
      <Dialog
        open={dialog}
        onOpenChange={(open) => {
          if (!install.isPending) setDialog(open);
        }}
      >
        <DialogContent size="form">
          <DialogTitle>{msg("Install soviff-orchestration")}</DialogTitle>
          <DialogDescription>{msg("Soviff installs this skill in the active Codex and Claude profiles. The skill loads the guide from the Soviff CLI used by the chat.")}</DialogDescription>
          {install.error && (
            <p role="alert" className="text-sm text-destructive">
              {install.error.message}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={install.isPending}
              onClick={() => setDialog(false)}
            >
              {msg("Cancel")}
            </Button>
            <Button
              disabled={install.isPending}
              onClick={() => install.mutate()}
            >
              {install.isPending ? msg("Installing…") : msg("Install skill")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
