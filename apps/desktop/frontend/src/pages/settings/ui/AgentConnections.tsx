import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  ChevronRight,
  ExternalLink,
  MoreHorizontal,
  ShieldAlert,
  X,
} from "lucide-react";
import { api } from "../../../shared/api/client";
import {
  type AgentHealth,
  useAgentHealth,
  invalidateProviderModels,
  modelControls,
  queryClient,
  useProviderModelsQuery,
} from "../../../shared/api/query-client";
import { refreshProviderUsage } from "../../../shared/api/provider-usage";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import {
  isAntigravity,
  type Provider,
} from "../../../entities/provider/model/types";
import { cliAgents } from "../../../entities/provider/model/cli-agents";
import {
  availableModes,
  approvalModeInfo,
  effortLabel,
  normalizeMode,
} from "../../../entities/harness/model/types";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { Switch } from "../../../shared/ui/switch";
import { SelectField } from "../../../shared/ui/select";
import { Input } from "../../../shared/ui/input";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../../../shared/ui/dropdown-menu";
import { SettingRow } from "./SettingRow";
import { modes } from "./GlobalSections";
import { rowId } from "./settings-navigation";

type AgentProps = {
  repo: string;
  providers: Provider[];
  providerId: string;
  providersLoading?: boolean;
  providerError: string;
  onReloadProviders: () => Promise<Provider[]>;
  target?: string;
  onToast: (message: string) => void;
};
type Chip = { label: string; remove: () => void };

function Tokens({
  label,
  chips,
  placeholder,
  onAdd,
}: {
  label: string;
  chips: Chip[];
  placeholder: string;
  onAdd: (text: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const id = useId();
  const committing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  async function commit() {
    const value = draft.trim();
    if (!value || committing.current) return;
    committing.current = true;
    try {
      await onAdd(value);
      setDraft("");
    } catch {
      input.current?.focus();
    } finally {
      committing.current = false;
    }
  }
  return (
    <div className="mt-3 space-y-1">
      <label className="block text-xs text-muted-foreground" htmlFor={id}>
        {label}
      </label>
      <div
        className="flex min-h-7 flex-wrap items-center gap-1 rounded-md border border-border bg-muted/30 px-3 py-0.5 focus-within:ring-1 focus-within:ring-ring"
        onClick={() => input.current?.focus()}
      >
        {chips.map(({ label: name, remove }, i) => (
          <span
            key={i}
            className="inline-flex items-center gap-1 rounded bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
          >
            {name}
            <button
              aria-label={"Remove " + name}
              onClick={(e) => {
                e.stopPropagation();
                remove();
              }}
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          ref={input}
          aria-label={label}
          value={draft}
          placeholder={chips.length ? "" : placeholder}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void commit();
            }
            if (e.key === "Escape") setDraft("");
          }}
          onBlur={() => void commit()}
          className="min-w-10 flex-1 bg-transparent py-0.5 font-mono text-xs outline-none placeholder:text-muted-foreground"
        />
      </div>
    </div>
  );
}

function LaunchField({
  label,
  value,
  initial,
  placeholder,
  onSave,
}: {
  label: string;
  value: string;
  initial: string;
  placeholder?: string;
  onSave: (value: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(value);
  const [pending, setPending] = useState(false);
  const id = useId();
  useEffect(() => setDraft(value), [value]);
  async function commit(text: string) {
    if (pending || text === value) return;
    setPending(true);
    try {
      await onSave(text);
    } catch {
      setDraft(value);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          variant="code"
          className="h-7 flex-1 border-border text-foreground dark:bg-muted/30"
          value={draft}
          placeholder={placeholder}
          readOnly={pending}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit(draft)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing)
              e.currentTarget.blur();
            if (e.key === "Escape") setDraft(value);
          }}
        />
        {value !== initial && (
          <Button
            variant="ghost"
            size="xs"
            aria-label={"Reset " + label.toLowerCase()}
            disabled={pending}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void commit(initial)}
          >
            Reset
          </Button>
        )}
      </div>
    </div>
  );
}

function environmentText(env: Provider["env"]) {
  return Object.entries(env ?? {})
    .map(
      ([key, value]) =>
        key +
        "=" +
        (/^[a-zA-Z0-9._:/-]*$/.test(value)
          ? value
          : "'" + value.replaceAll("'", "'\\''") + "'"),
    )
    .join(" ");
}

function Choice({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: { value: string; label: ReactNode }[];
  change: (v: string) => void;
}) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-3 text-xs text-muted-foreground">
      <span>{label}</span>
      <SelectField
        aria-label={label}
        size="xs"
        className="h-6 max-w-[75%] border-border dark:bg-muted/30 text-xs text-foreground"
        value={value}
        options={options}
        onValueChange={change}
      />
    </div>
  );
}

function AgentRow({
  p,
  open,
  toggle,
  reload,
  notify,
  repo,
}: {
  p: Provider;
  open: boolean;
  toggle: () => void;
  reload: AgentProps["onReloadProviders"];
  notify: AgentProps["onToast"];
  repo: string;
}) {
  const { settings, updateSettings } = useSettingsStore();
  const agy = isAntigravity(p);
  const preset = cliAgents.find(
    (x) => x.name === p.name || x.binary === p.binary,
  );
  const guide =
    preset?.guide ??
    (p.kind === "codex"
      ? "https://developers.openai.com/codex/cli/"
      : p.kind === "claude"
        ? "https://code.claude.com/docs/en/setup"
        : undefined);
  const enabled = !settings.disabledAgents.includes(p.id);
  const [menu, setMenu] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [terminal, setTerminal] = useState(false);
  const login = useRef<AbortController | null>(null);
  useEffect(() => () => login.current?.abort(), []);
  const health = useAgentHealth(p, open || menu || terminal, terminal);
  const catalog = useProviderModelsQuery(
    p,
    open && p.ready && health.data?.ok === true,
    repo,
  );
  const models = [
    ...new Set([
      ...(p.model ? [p.model] : []),
      ...(catalog.data?.models || []),
    ]),
  ];
  const efforts = modelControls(p, catalog.data, p.model, p.effort).efforts;
  const effort = p.effort ?? (agy ? "medium" : "");
  const mode = settings.agentPermissionOverrides[p.id] || "";
  const effective = normalizeMode(mode || settings.agentPermissionDefault, p);
  const report = (error: unknown) => notify(String(error));
  async function patch(changes: object) {
    try {
      await api("agent/update", { id: p.id, patch: changes });
      await reload();
      invalidateProviderModels(p.id);
      if (!("model" in changes || "effort" in changes))
        await queryClient.invalidateQueries({
          queryKey: ["agent-health", p.id],
        });
    } catch (error) {
      report(error);
      throw error;
    }
  }
  function save(changes: object) {
    void patch(changes).catch(() => {});
  }
  function permissions(value: string) {
    void updateSettings({
      agentPermissionOverrides: {
        ...useSettingsStore.getState().settings.agentPermissionOverrides,
        [p.id]: value,
      },
    }).catch(report);
  }
  const permissionsFlag =
    effective === "full-access"
      ? p.kind === "codex"
        ? "--dangerously-bypass-approvals-and-sandbox"
        : "--dangerously-skip-permissions"
      : effective === "accept-edits"
        ? p.kind === "claude"
          ? "--permission-mode acceptEdits"
          : "--mode accept-edits"
        : "";
  const chips: Chip[] = [];
  if (permissionsFlag && (agy || p.kind === "claude" || p.kind === "codex"))
    chips.push({ label: permissionsFlag, remove: () => permissions("own") });
  if (p.model)
    chips.push({
      label: "--model " + p.model,
      remove: () => save({ model: "" }),
    });
  if (effort)
    chips.push({
      label: "--effort " + effort,
      remove: () => save({ effort: "" }),
    });
  (p.extraArgs || []).forEach((label, i) =>
    chips.push({ label, remove: () => save({ removeArgument: i }) }),
  );
  const cmd = [
    p.binary,
    ...(effort ? ["--effort " + effort] : []),
    ...chips
      .map((c) => c.label)
      .filter((label) => label !== "--effort " + effort),
    ...Object.keys(p.env || {}),
  ].join(" ");
  function connected() {
    invalidateProviderModels(p.id);
    void health.refetch();
    if (agy && !useSettingsStore.getState().settings.hiddenStatusSegments?.includes("antigravity"))
      void refreshProviderUsage(queryClient, "antigravity").catch(() => {});
    notify(p.name + " signed in");
  }
  useEffect(() => {
    if (terminal && health.data?.ok) {
      setTerminal(false);
      connected();
    }
  }, [terminal, health.data?.ok]);
  async function signIn(method = "") {
    const controller = new AbortController();
    login.current = controller;
    setAuthenticating(true);
    try {
      const result = await api<AgentHealth>(
        "agent/browser-sign-in",
        { provider: p.id, authMethod: method },
        controller.signal,
      );
      if (result.terminalOpened) setTerminal(true);
      else if (result.ok) connected();
      else notify(result.detail);
    } catch (e) {
      if (!controller.signal.aborted) report(e);
    } finally {
      setAuthenticating(false);
    }
  }
  const methods = health.data?.authMethods || [];
  const signInActions = methods.length ? (
    methods.map((method) => (
      <DropdownMenuItem key={method.id} onSelect={() => void signIn(method.id)}>
        {method.name}
      </DropdownMenuItem>
    ))
  ) : p.kind !== "acp" ? (
    <DropdownMenuItem onSelect={() => void signIn()}>Sign in…</DropdownMenuItem>
  ) : p.loginArgs?.length ? (
    <DropdownMenuItem
      onSelect={() =>
        void api("agent/sign-in", { agent: { providers: [p] } })
          .then(() => setTerminal(true))
          .catch(report)
      }
    >
      Sign in…
    </DropdownMenuItem>
  ) : null;
  const field = (value: string, label: ReactNode = value) => ({ value, label });
  const permLabel = (label: string, full: boolean) => (
    <span
      className={
        "inline-flex items-center gap-1" + (full ? " text-amber-500" : "")
      }
    >
      {full && <ShieldAlert className="size-3.5 text-amber-500" />}
      {label}
    </span>
  );
  const choices = (
    <>
      <Choice
        label="Model"
        value={p.model || ""}
        options={[
          field("", "Agent default"),
          ...models.map((id) =>
            field(id, catalog.data?.modelOptions?.[id]?.displayName || id),
          ),
        ]}
        change={(model) => save({ model })}
      />
      {(efforts.length > 0 || effort) && (
        <Choice
          label="Reasoning effort"
          value={effort}
          options={[
            field("", "Agent default"),
            ...[
              ...new Set([
                ...efforts.map((e) => e.reasoningEffort),
                ...(effort ? [effort] : []),
              ]),
            ].map((id) => field(id, effortLabel(id))),
          ]}
          change={(effort) => save({ effort })}
        />
      )}
      <Choice
        label="Permissions"
        value={mode}
        options={[
          field(
            "",
            <>
              Same as all agents ·{" "}
              {permLabel(
                approvalModeInfo(
                  normalizeMode(settings.agentPermissionDefault, p),
                ).name,
                normalizeMode(settings.agentPermissionDefault, p) ===
                  "full-access",
              )}
            </>,
          ),
          ...availableModes(p).map((v) =>
            field(v, permLabel(approvalModeInfo(v).name, v === "full-access")),
          ),
        ]}
        change={permissions}
      />
    </>
  );
  return (
    <div
      className={"py-3 " + (!p.ready ? "opacity-70" : "")}
      id={rowId("Enable " + p.name)}
      data-agent-row={p.id}
    >
      <div
        className="-mx-2 flex cursor-pointer flex-wrap items-center gap-3 rounded-md px-2 py-1 hover:bg-accent"
        onClick={(e) => {
          if (
            e.target instanceof Element &&
            e.currentTarget.contains(e.target) &&
            !e.target.closest("button,a,input")
          )
            toggle();
        }}
      >
        <div className="grid size-7 shrink-0 place-items-center rounded-md border border-border/50 bg-background/50">
          <AgentIcon
            agent={agy ? "antigravity" : p.kind === "acp" ? p.id : p.kind}
            className="size-4"
          />
        </div>
        <div className={"min-w-32 flex-1 " + (!enabled ? "opacity-45" : "")}>
          <button
            className="text-sm leading-none font-medium"
            aria-expanded={open}
            onClick={toggle}
          >
            {p.name}
          </button>
          {mode && (
            <span className="ml-2 inline-flex items-center rounded-full bg-muted px-2 text-[11px] text-muted-foreground">
              {approvalModeInfo(effective).name}
            </span>
          )}
          <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
            {cmd}
          </div>
        </div>
        <Switch
          aria-label={"Enable " + p.name}
          checked={enabled}
          onCheckedChange={(v) =>
            void updateSettings({
              disabledAgents: v
                ? settings.disabledAgents.filter((id) => id !== p.id)
                : [...settings.disabledAgents, p.id],
            }).catch(report)
          }
        />
        <DropdownMenu modal={false} open={menu} onOpenChange={setMenu}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={p.name + " actions"}
            >
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {health.data?.signInRequired && signInActions}
            {health.data?.ok && <DropdownMenuItem disabled>Signed in</DropdownMenuItem>}
            {guide && (
              <DropdownMenuItem asChild>
                <a href={guide} target="_blank" rel="noreferrer">
                  {p.ready ? "Docs" : "Install"}
                  <ExternalLink className="ml-auto size-3" />
                </a>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() =>
                void health
                  .refetch()
                  .then((r) => notify(r.data?.detail || String(r.error)))
              }
            >
              Check connection
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={(open ? "Hide " : "Show ") + p.name + " settings"}
          aria-expanded={open}
          onClick={toggle}
          className={open ? "bg-muted/70" : ""}
        >
          <ChevronRight className={open ? "size-4 rotate-90" : "size-4"} />
        </Button>
      </div>
      {open && (
        <div className="mt-3 space-y-2 pl-10">
          {!p.ready && choices}
          <LaunchField
            label="Command"
            value={p.binary}
            initial={
              preset?.binary ??
              (p.kind === "codex" || p.kind === "claude" ? p.kind : p.binary)
            }
            onSave={(binary) => patch({ binary })}
          />
          {p.ready ? (
            <>
              {choices}
              <Tokens
                label="Arguments"
                chips={chips}
                placeholder="No default arguments"
                onAdd={(addArgument) => patch({ addArgument })}
              />
              <LaunchField
                label="Environment variables"
                value={environmentText(p.env)}
                placeholder="No default environment variables"
                initial=""
                onSave={(environmentText) => patch({ environmentText })}
              />
              <p className="text-[11px] text-muted-foreground">
                Override the binary path or name, and edit the default launch
                arguments or environment for this agent.
              </p>
              {health.data?.signInRequired && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span>Sign in required</span>
                  {methods.length
                    ? methods.map((m) => (
                        <Button
                          key={m.id}
                          variant="outline"
                          size="xs"
                          disabled={authenticating}
                          onClick={() => void signIn(m.id)}
                        >
                          {m.name}
                        </Button>
                      ))
                    : p.kind !== "acp" && (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={authenticating}
                          onClick={() => void signIn()}
                        >
                          Sign in
                        </Button>
                      )}
                </div>
              )}
            </>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              If {p.name} is installed outside PATH, enter the full path to its
              executable on this host.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function AgentConnections(props: AgentProps) {
  const { settings, updateSettings } = useSettingsStore();
  const [expanded, setExpanded] = useState<string[]>(
    props.providerId ? [props.providerId] : [],
  );

  useEffect(() => {
    const match = props.providers.find((p) =>
      ["Enable " + p.name, p.name + " permissions", p.name + " arguments"].some(
        (name) => rowId(name) === props.target,
      ),
    );
    const id = match?.id || props.providerId;
    if (id) setExpanded((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, [props.providers, props.target, props.providerId]);
  const { refresh, refreshing } = useRefresh(async () => {
    try {
      await props.onReloadProviders();
      await Promise.all(["agent-health", "models"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    } catch (e) {
      props.onToast(String(e));
    }
  });
  return (
    <div className="space-y-8">
      <section>
        <h2 className="text-sm font-semibold">New agents</h2>
        <p className="mb-1 text-xs text-muted-foreground">
          Defaults for new agents on this host.
        </p>
        <SettingRow name="Default agent">
          <SelectField
            aria-label="Default agent"
            size="sm"
            className="w-52 max-w-full"
            value={settings.automaticAgent ? "" : settings.provider}
            options={[
              { value: "", label: "Auto" },
              ...props.providers
                .filter(
                  (p) =>
                    p.id === settings.provider ||
                    (p.ready && !settings.disabledAgents.includes(p.id)),
                )
                .map((p) => ({
                  value: p.id,
                  label: (
                    <span className="inline-flex items-center gap-2">
                      <AgentIcon agent={p.id} className="size-3.5" />
                      {p.name}
                    </span>
                  ),
                })),
            ]}
            onValueChange={(provider) =>
              void updateSettings({ provider, automaticAgent: !provider })
            }
          />
        </SettingRow>
        <SettingRow
          name="Agent permissions"
          value={settings.agentPermissionDefault}
          options={modes}
          onSave={(agentPermissionDefault) =>
            updateSettings({ agentPermissionDefault })
          }
        />
      </section>
      {props.providerError && <p role="alert">{props.providerError}</p>}
      {props.providersLoading && (
        <p
          role="status"
          className="rounded-md border border-dashed py-6 text-center text-sm text-muted-foreground"
        >
          Detecting installed agents…
        </p>
      )}
      {!props.providersLoading &&
        !props.providerError &&
        !props.providers.some((p) => p.ready) && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-dashed p-3 text-sm text-muted-foreground">
            No agents detected. If one is installed, the probe may have timed
            out.
            <Button
              size="xs"
              variant="ghost"
              aria-busy={refreshing}
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              <RefreshIcon busy={refreshing} className="size-3" /> Refresh
            </Button>
          </div>
        )}
      {[true, false].map((installed) => {
        const list = props.providers.filter((p) => p.ready === installed);
        if (!list.length) return null;
        return (
          <section key={String(installed)}>
            <div className="mb-3 flex items-center gap-2 px-1">
              <h2 className="text-sm font-semibold">
                {installed ? "Installed" : "Available to install"}
              </h2>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                {list.length} {installed ? "detected" : "agents"}
              </span>
              {installed && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="ml-auto"
                  aria-busy={refreshing}
                  disabled={refreshing}
                  onClick={() => void refresh()}
                >
                  <RefreshIcon busy={refreshing} className="size-3" />
                  {refreshing ? "Refreshing…" : "Refresh"}
                </Button>
              )}
            </div>
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/50 dark:bg-background px-5 shadow-xs">
              {list.map((p) => (
                <AgentRow
                  key={p.id}
                  p={p}
                  open={expanded.includes(p.id)}
                  toggle={() =>
                    setExpanded((old) =>
                      old.includes(p.id)
                        ? old.filter((id) => id !== p.id)
                        : [...old, p.id],
                    )
                  }
                  repo={props.repo}
                  reload={props.onReloadProviders}
                  notify={props.onToast}
                />
              ))}
            </div>
          </section>
        );
      })}
      <section>
        <SettingRow
          name="Share Codex history across accounts"
          detail="Share local Codex sessions between accounts on this host."
          value={settings.shareCodexHistory}
          onSave={(v) => updateSettings({ shareCodexHistory: v === "true" })}
        />
        <SettingRow
          name="Delete agent history with workspace"
          detail="Delete saved chats when you delete their workspace."
          value={settings.deleteWorkspaceChats}
          onSave={(v) => updateSettings({ deleteWorkspaceChats: v === "true" })}
        />
      </section>
      <section>
        <h2 className="text-sm font-semibold">Local host</h2>
        <SettingRow
          name="Check for agent CLI updates"
          detail="Check installed agents for updates and show available versions in the status bar."
          value={settings.checkAgentCliUpdates}
          onSave={(v) => updateSettings({ checkAgentCliUpdates: v === "true" })}
        />
        <SettingRow
          name="Folder trust prompt"
          value={settings.agentWorkspaceTrustEnabled}
          onSave={(v) =>
            updateSettings({ agentWorkspaceTrustEnabled: v === "true" })
          }
        />
        <SettingRow
          name="Generated chat titles"
          value={settings.generatedChatTitles}
          onSave={(v) => updateSettings({ generatedChatTitles: v === "true" })}
        />
        <SettingRow
          name="Keep computer awake"
          value={settings.keepComputerAwake}
          options={[
            ["on", "On"],
            ["agent", "While agents work"],
            ["off", "Off"],
          ]}
          onSave={(keepComputerAwake) => updateSettings({ keepComputerAwake })}
        />
      </section>
      <section>
        <h2 className="text-sm font-semibold">Prompt cache timer</h2>
        <p className="mb-3 text-xs text-muted-foreground">
          Claude caches your conversation between turns. The countdown shows how
          long your current cache may last.
        </p>
        <SettingRow
          name="Cache timer"
          detail="Show a countdown in the sidebar after a Claude agent becomes idle."
          value={settings.promptCacheTimerEnabled}
          onSave={(v) =>
            updateSettings({ promptCacheTimerEnabled: v === "true" })
          }
        />
        {settings.promptCacheTimerEnabled && (
          <SettingRow
            name="Timer duration"
            detail="Match this to your provider’s cache TTL."
            value={String(settings.promptCacheTtlMs)}
            options={[
              ["300000", "5 minutes"],
              ["3600000", "1 hour"],
            ]}
            onSave={(v) => updateSettings({ promptCacheTtlMs: Number(v) })}
          />
        )}
      </section>
    </div>
  );
}
