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
        <div className="space-y-4 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 basis-52 items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-background/50">
                <Workflow className="size-5" />
              </span>
              <div className="min-w-0 space-y-1">
                <div className="font-medium">{skill}</div>
                <p className="text-xs text-muted-foreground">{msg("Gives agents the instructions for coordinating workers, handing off work and collecting results.")}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <RefreshButton
                size="icon-sm"
                variant="ghost"
                aria-label={msg("Refresh agent coverage")}
                pending={coverage.isFetching}
                onRefresh={() => coverage.refetch()}
              />
              {installed ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Check className="size-4" />{msg(" Installed")}</span>
              ) : (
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
            </div>
          </div>
          <div
            id="agent-coverage"
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={msg("Agent coverage")}
          >
            {agents.map(({ id, name }) => (
              <span
                key={id}
                className="inline-flex items-center gap-2 rounded-md border border-border bg-background/35 px-2.5 py-1 text-xs"
              >
                <AgentIcon agent={id} className="size-3.5" />
                {name} ·{" "}
                {(coverage.data?.[id] && msg(coverage.data[id])) ||
                  (coverage.isError ? msg("Unavailable") : msg("Checking…"))}
              </span>
            ))}
          </div>
          <div className="flex items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
            <AgentIcon agent="antigravity" className="size-3.5" />
            <span>{msg("Antigravity")}</span>
            <span aria-hidden>·</span>
            <span>{msg("Orchestration guide is included with the Soviff CLI.")}</span>
          </div>
          {conflict && (
            <p role="status" className="text-xs text-muted-foreground">{msg("A custom skill already uses this name in one of the active profiles.")}</p>
          )}
          {coverage.error && (
            <p role="alert" className="text-sm text-destructive">
              {coverage.error.message}
            </p>
          )}
        </div>
      </SettingsGroup>
      {children}
      <SettingsGroup id="how-to-use-it" title={msg("How to use it")}>
        <div className="space-y-2 py-4">
          <p className="text-xs text-muted-foreground">{msg("Start a request with ")}<code>/{skill}</code>{msg(" in a Codex, Claude, or Antigravity chat. Antigravity loads the guide from the Soviff CLI.")}</p>
          {examples.map(({ title, prompt }) => (
            <div
              key={title}
              className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/35 px-3 py-2.5"
            >
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium">{title}</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {prompt}
                </p>
              </div>
              <Button
                size="icon-sm"
                variant="ghost"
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
        </div>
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
