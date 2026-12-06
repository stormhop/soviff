import { msg } from "../../../shared/i18n/use-translate";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, LoaderCircle } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { SelectField } from "../../../shared/ui/select";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import {
  isAntigravity,
  providerDisplayName,
  type Provider,
} from "../../../entities/provider/model/types";
import { shortEffortLabel } from "../../../entities/harness/model/types";
import { modelControls, useProviderModelsQuery } from "../../../shared/api/query-client";
import { AgentLaunchSubmenu, type NewChatOptions } from "../../tab-bar/NewTabMenu";

export type HandoffChoice = {
  provider: string;
  model?: string;
  effort?: string;
  context: "focused" | "full";
};

type Selection = { agent: string; options: NewChatOptions };

function iconFor(agent: Provider) {
  return isAntigravity(agent) ? "antigravity" : agent.id;
}

function AgentRow({
  agent,
  repo,
  current,
  onPick,
}: {
  agent: Provider;
  repo: string;
  current?: NewChatOptions;
  onPick: (options: NewChatOptions) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-9 items-stretch rounded-[7px] has-[[data-highlighted]]:bg-accent has-[[data-state=open]]:bg-accent">
      <DropdownMenuItem
        variant="launch"
        className="min-w-0 flex-1 rounded-r-none px-2 py-1.5 focus:bg-transparent dark:focus:bg-transparent"
        onSelect={() => onPick({})}
      >
        <AgentIcon agent={iconFor(agent)} />
        <span className="min-w-0 flex-1 truncate">{agent.name}</span>
      </DropdownMenuItem>
      <DropdownMenuSub open={open} onOpenChange={setOpen}>
        <DropdownMenuSubTrigger
          variant="launch-row"
          hideChevron
          aria-label={msg("Choose {{agent}} model", { agent: providerDisplayName(agent.name) })}
          className="flex w-9 shrink-0 items-center justify-center rounded-l-none rounded-r-[7px] border-l border-menu-separator px-0 py-0 text-muted-foreground"
        >
          <ChevronRight className="size-3.5 shrink-0 opacity-75" />
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent variant="picker" sideOffset={6} alignOffset={-4} collisionPadding={8} avoidCollisions className="p-0">
          <AgentLaunchSubmenu agent={agent} repo={repo} open={open} initial={current} onPick={onPick} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </div>
  );
}

export function HandoffDialog({
  agents,
  source,
  session,
  repo,
  defaultAgent,
  onCancel,
  onStart,
}: {
  agents: Provider[];
  source?: Provider;
  session: string;
  repo: string;
  defaultAgent?: string;
  onCancel: () => void;
  onStart: (choice: HandoffChoice) => Promise<void>;
}) {
  const ready = agents.filter((agent) => agent.ready && agent.id !== source?.id);
  const fallback = ready.find((agent) => agent.id === defaultAgent) ?? ready[0];
  const [pick, setPick] = useState<Selection | null>(null);
  const [context, setContext] = useState<"focused" | "full">("focused");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const agent = ready.find((candidate) => candidate.id === pick?.agent) ?? fallback;
  const options = pick?.agent === agent?.id ? pick.options : {};
  const { data: catalog } = useProviderModelsQuery(agent ?? null, Boolean(agent), repo);
  const controls = useMemo(
    () => modelControls(agent, catalog, options.model, options.effort),
    [agent, catalog, options.model, options.effort],
  );
  const modelName = controls.model ? catalog?.modelOptions?.[controls.model]?.displayName || controls.model : "";
  const sessionName = session.trim() || msg("Current session");

  async function start() {
    if (!agent || busy) return;
    setBusy(true);
    setError("");
    try {
      await onStart({ provider: agent.id, model: controls.model || undefined, effort: controls.effort || undefined, context });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>{msg("Hand off to another agent")}</DialogTitle>
          <DialogDescription size="compact">
            {source
              ? msg("From {{agent}} · {{session}} · original stays unchanged", { agent: providerDisplayName(source.name), session: sessionName })
              : msg("{{session}} · original stays unchanged", { session: sessionName })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-1.5">
          <span className="text-[13px] font-medium">{msg("Agent")}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild disabled={busy || !agent}>
              <button
                type="button"
                aria-label={msg("Agent")}
                className="flex h-9 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-transparent px-3 text-left text-[13px] outline-none transition-colors hover:bg-accent/50 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
              >
                {agent ? (
                  <>
                    <AgentIcon agent={iconFor(agent)} />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{msg("{{agent}} (Chat)", { agent: providerDisplayName(agent.name) })}</span>
                      {modelName && <span className="text-muted-foreground"> · {modelName}</span>}
                      {controls.effort && <span className="text-muted-foreground"> · {shortEffortLabel(controls.effort)}</span>}
                    </span>
                  </>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{msg("Select an agent")}</span>
                )}
                <ChevronDown className="size-4 shrink-0 opacity-50" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[var(--radix-dropdown-menu-trigger-width)]">
              {ready.map((candidate) => (
                <AgentRow
                  key={candidate.id}
                  agent={candidate}
                  repo={repo}
                  current={pick?.agent === candidate.id ? pick.options : undefined}
                  onPick={(next) => setPick({ agent: candidate.id, options: next })}
                />
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {ready.length === 0 && (
            <p className="text-xs text-muted-foreground">{msg("No other agents are ready. Set one up in Settings → Agents.")}</p>
          )}
        </div>
        <div className="grid min-w-0 gap-1.5">
          <span className="text-[13px] font-medium">{msg("Context")}</span>
          <SelectField
            aria-label={msg("Context")}
            className="w-full min-w-0"
            required
            disabled={busy}
            value={context}
            onValueChange={(value) => setContext(value === "full" ? "full" : "focused")}
            options={[
              { value: "focused", label: msg("Latest status (recommended)") },
              { value: "full", label: msg("Full transcript") },
            ]}
          />
          {context === "full" && (
            <p className="text-xs text-muted-foreground">{msg("Slower, and uses more of your plan or API credits.")}</p>
          )}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onCancel}>
            {msg("Cancel")}
          </Button>
          <Button type="button" size="sm" disabled={busy || !agent} onClick={() => void start()}>
            {busy && <LoaderCircle className="size-3.5 animate-spin" />}
            {busy ? msg("Starting…") : msg("Start session")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
