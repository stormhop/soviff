import { msg } from "../../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  ExternalLink,
  Info,
  Loader2,
  MoreHorizontal,
  ShieldAlert,
  X,
} from "lucide-react";
import { api } from "../../../shared/api/client";
import { useRouterStore } from "../../../shared/router/hash-router";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../../shared/ui/tooltip";
import { SettingRow } from "./SettingRow";
import { SettingsGroup } from "./SettingsGroup";
import {
  AgentRuntimeInstall,
  isRuntimeRunning,
  useAgentRuntimeAction,
  useAgentRuntimeStatus,
  type RuntimeStatus,
} from "./AgentRuntimeInstall";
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

function defaultImportDir(p: Provider) {
  if (p.kind === "codex") return "~/.codex";
  if (p.kind === "claude") return "~/.claude";
  return "";
}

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
    <div className="space-y-1.5">
      <label className="block text-xs text-muted-foreground" htmlFor={id}>
        {label}
      </label>
      <div
        className="flex min-h-8 flex-wrap items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2.5 py-1 focus-within:ring-1 focus-within:ring-ring"
        onClick={() => input.current?.focus()}
      >
        {chips.map(({ label: name, remove }, i) => (
          <span
            key={i}
            className="inline-flex items-center gap-1 rounded bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] text-foreground/85"
          >
            {name}
            <button
              type="button"
              aria-label={msg("Remove ") + name}
              className="text-muted-foreground hover:text-foreground"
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
  labelTooltip,
  value,
  initial,
  placeholder,
  onSave,
}: {
  label: string;
  labelTooltip?: string;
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
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <label htmlFor={id} className="text-xs text-muted-foreground">
          {label}
        </label>
        {labelTooltip && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={label + msg(" info")}
                className="inline-flex text-muted-foreground hover:text-foreground"
              >
                <Info className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs">
              {labelTooltip}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          variant="code"
          className="h-8 flex-1 border-border text-foreground dark:bg-muted/30"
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
            aria-label={msg("Reset ") + label.toLowerCase()}
            disabled={pending}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void commit(initial)}
          >
            {msg("Reset")}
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
        className="h-7 max-w-[75%] border-border dark:bg-muted/30 text-xs text-foreground"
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
  runtime,
}: {
  p: Provider;
  open: boolean;
  toggle: () => void;
  reload: AgentProps["onReloadProviders"];
  notify: AgentProps["onToast"];
  repo: string;
  runtime?: RuntimeStatus;
}) {
  const { settings, updateSettings } = useSettingsStore();
  const agy = isAntigravity(p);
  const runtimeKind = agy ? "agy" : p.kind;
  const report = (error: unknown) => notify(String(error));
  const runtimeAction = useAgentRuntimeAction(runtimeKind, {
    onRemoved: () => {
      void reload();
      invalidateProviderModels(p.id);
      void queryClient.invalidateQueries({ queryKey: ["agent-health", p.id] });
      notify(msg("Removed downloaded {{v0}} runtime", { v0: p.name }));
    },
    onError: report,
  });
  const runtimeRunning = isRuntimeRunning(runtime);
  const runtimeBusy = runtimeAction.isPending || runtimeRunning;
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
  const importDefault = defaultImportDir(p);
  const [menu, setMenu] = useState(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [terminal, setTerminal] = useState(false);
  const login = useRef<AbortController | null>(null);
  useEffect(() => () => login.current?.abort(), []);
  const health = useAgentHealth(p, open || menu || terminal, terminal);
  const catalog = useProviderModelsQuery(
    p,
    open && p.ready,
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
  const effortChoice = !agy || efforts.some((option) => option.reasoningEffort === effort)
    ? effort
    : "";
  const mode = settings.agentPermissionOverrides[p.id] || "";
  const effective = normalizeMode(mode || settings.agentPermissionDefault, p);
  async function patch(changes: object) {
    try {
      await api("agent/update", { id: p.id, patch: changes });
      await reload();
      invalidateProviderModels(p.id);
      if (!("model" in changes || "effort" in changes || "importDir" in changes))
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
  const accountKind = agy ? "antigravity" : p.kind === "codex" || p.kind === "claude" ? p.kind : undefined;
  const openAccounts = () => useRouterStore.getState().navigate({ screen: "settings", settingsSection: "accounts", target: accountKind });
  const signInActions = accountKind ? (
    <DropdownMenuItem onSelect={openAccounts}>{msg("Sign-in options")}</DropdownMenuItem>
  ) : methods.length ? (
    methods.map((method) => (
      <DropdownMenuItem key={method.id} onSelect={() => void signIn(method.id)}>
        {method.name}
      </DropdownMenuItem>
    ))
  ) : p.kind !== "acp" ? (
    <DropdownMenuItem onSelect={() => void signIn()}>{msg("Sign in…")}</DropdownMenuItem>
  ) : p.loginArgs?.length ? (
    <DropdownMenuItem
      onSelect={() =>
        void api("agent/sign-in", { agent: { providers: [p] } })
          .then(() => setTerminal(true))
          .catch(report)
      }
    >
      {msg("Sign in…")}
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
    <div className="space-y-2.5">
      {(models.length > 0 || p.model) && (
        <Choice
          label={msg("Model")}
          value={p.model || ""}
          options={[
            field("", "Agent default"),
            ...models.map((id) =>
              field(id, catalog.data?.modelOptions?.[id]?.displayName || id),
            ),
          ]}
          change={(model) => save({ model })}
        />
      )}
      {(efforts.length > 0 || effortChoice) && (
        <Choice
          label={msg("Reasoning effort")}
          value={effortChoice}
          options={[
            field("", msg("Default")),
            ...[
              ...new Set([
                ...efforts.map((e) => e.reasoningEffort),
                ...(effortChoice ? [effortChoice] : []),
              ]),
            ].map((id) => field(id, effortLabel(id))),
          ]}
          change={(effort) => save({ effort })}
        />
      )}
      <div id={rowId(p.name + " permissions")}>
        <Choice
          label={msg("Permissions")}
          value={mode}
          options={[
            field(
              "",
              <>{msg("Same as all agents ·")}{" "}
                {permLabel(
                  approvalModeInfo(
                    normalizeMode(settings.agentPermissionDefault, p),
                    p,
                  ).name,
                  normalizeMode(settings.agentPermissionDefault, p) ===
                    "full-access",
                )}
              </>,
            ),
            ...availableModes(p).map((v) =>
              field(v, permLabel(approvalModeInfo(v, p).name, v === "full-access")),
            ),
          ]}
          change={permissions}
        />
      </div>
    </div>
  );
  const commandOverride = Boolean(runtime && p.binary !== runtimeKind);
  const externalOnly = Boolean(runtime && (commandOverride || runtime.external));

  return (
    <div
      className={"p-2.5 " + (!p.ready ? "opacity-80" : "")}
      id={rowId("Enable " + p.name)}
      data-agent-row={p.id}
    >
      <div
        className={
          "flex cursor-pointer flex-wrap items-center gap-3 rounded-lg px-3 py-2 transition-colors " +
          (open
            ? "border border-border/60 bg-muted/40"
            : "border border-transparent hover:bg-accent/60")
        }
        onClick={(e) => {
          if (
            e.target instanceof Element &&
            e.currentTarget.contains(e.target) &&
            !e.target.closest("button,a,input")
          )
            toggle();
        }}
      >
        <div className="grid size-8 shrink-0 place-items-center rounded-lg border border-border/50 bg-background/60">
          <AgentIcon
            agent={agy ? "antigravity" : p.kind === "acp" ? p.id : p.kind}
            className="size-4"
          />
        </div>
        <div className={"min-w-32 flex-1 " + (!enabled ? "opacity-45" : "")}>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="text-sm leading-none font-medium"
              aria-expanded={open}
              onClick={toggle}
            >
              {p.name}
            </button>
            {mode && (
              <span className="inline-flex items-center rounded-full bg-muted px-2 text-[11px] text-muted-foreground">
                {approvalModeInfo(effective, p).name}
              </span>
            )}
          </div>
          <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
            {cmd}
          </div>
        </div>
        {!p.ready && runtime && !runtime.version && !externalOnly && (
          <Button
            size="xs"
            variant="outline"
            disabled={runtimeBusy}
            onClick={() => runtimeAction.mutate("install")}
          >
            {runtimeBusy && (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
            )}
            {runtimeRunning ? msg("Installing…") : msg("Install")}
          </Button>
        )}
        <Switch
          aria-label={msg("Enable ") + p.name}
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
              aria-label={p.name + msg(" actions")}
            >
              <MoreHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {health.data?.signInRequired && signInActions}
            {health.data?.ok && <DropdownMenuItem disabled>{msg("Signed in")}</DropdownMenuItem>}
            {guide && (
              <DropdownMenuItem asChild>
                <a href={guide} target="_blank" rel="noreferrer">
                  {p.ready || runtime ? msg("Docs") : msg("Install guide")}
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
              {msg("Check connection")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={(open ? msg("Hide ") : msg("Show ")) + p.name + msg(" settings")}
          aria-expanded={open}
          onClick={toggle}
          className={
            open
              ? "rounded-md bg-muted/80 text-foreground"
              : "rounded-md text-muted-foreground"
          }
        >
          <ChevronDown
            className={
              "size-4 transition-transform " + (open ? "rotate-0" : "-rotate-90")
            }
          />
        </Button>
      </div>
      {open && (
        <div className="space-y-3.5 px-4 pt-4 pb-2 pl-12">
          {runtime && (
            <AgentRuntimeInstall
              name={p.name}
              status={runtime}
              commandOverride={commandOverride}
              action={runtimeAction}
            />
          )}
          <div id={rowId(p.name + " command")}>
            <LaunchField
              label={msg("Command")}
              value={p.binary}
              initial={
                preset?.binary ??
                (p.kind === "codex" || p.kind === "claude" ? p.kind : p.binary)
              }
              onSave={(binary) => patch({ binary })}
            />
          </div>
          {choices}
          {p.ready ? (
            <>
              <div id={rowId(p.name + " arguments")}>
                <Tokens
                  label={msg("Arguments")}
                  chips={chips}
                  placeholder={msg("No default arguments")}
                  onAdd={(addArgument) => patch({ addArgument })}
                />
              </div>
              <LaunchField
                label={msg("Environment variables")}
                value={environmentText(p.env)}
                placeholder={msg("No default environment variables")}
                initial=""
                onSave={(environmentText) => patch({ environmentText })}
              />
              {importDefault && (
                <LaunchField
                  label={msg("Import {{v0}} conversations from", { v0: p.name })}
                  labelTooltip={`Directory Hunklo scans to import existing ${p.name} CLI sessions.`}
                  value={p.importDir || importDefault}
                  placeholder={importDefault}
                  initial={importDefault}
                  onSave={(dir) =>
                    patch({ importDir: dir.trim() === importDefault ? "" : dir.trim() })
                  }
                />
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">{msg("Override the executable path or name, default launch arguments, or environment variables for this agent.")}</p>
              {health.data?.signInRequired && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span>{msg("Sign in required")}</span>
                  {accountKind ? <Button variant="outline" size="xs" onClick={openAccounts}>{msg("Sign-in options")}</Button> : methods.length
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
                          {msg("Sign in")}
                        </Button>
                      )}
                </div>
              )}
            </>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground">{msg("If ")}{p.name}{msg(" is installed outside PATH, enter the full path to its executable on this host.")}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function AgentConnections(props: AgentProps) {
  const { settings, updateSettings } = useSettingsStore();
  const runtimes = useAgentRuntimeStatus();
  const [expanded, setExpanded] = useState<string[]>(
    props.providerId ? [props.providerId] : [],
  );

  useEffect(() => {
    const match = props.providers.find((p) =>
      ["Enable " + p.name, p.name + " permissions", p.name + " arguments", p.name + " command"].some(
        (name) => rowId(name) === props.target,
      ),
    );
    const id = match?.id || props.providerId;
    if (id) setExpanded((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, [props.providers, props.target, props.providerId]);
  const { refresh, refreshing } = useRefresh(async () => {
    try {
      await props.onReloadProviders();
      await Promise.all(
        ["agent-health", "models", "agent-runtime-status"].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      );
    } catch (e) {
      props.onToast(String(e));
    }
  });
  return (
    <div className="space-y-8">
      <SettingsGroup title={msg("New agents")} description={msg("Defaults for new agents on this host.")}>
        <SettingRow name="Default agent">
          <SelectField
            aria-label={msg("Default agent")}
            size="sm"
            className="w-52 max-w-full"
            value={settings.automaticAgent ? "" : settings.provider}
            options={[
              { value: "", label: msg("Auto") },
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
      </SettingsGroup>
      {props.providerError && <p role="alert">{props.providerError}</p>}
      {props.providersLoading && (
        <p
          role="status"
          className="rounded-md border border-dashed py-6 text-center text-sm text-muted-foreground"
        >
          {msg("Detecting installed agents…")}
        </p>
      )}
      {!props.providersLoading &&
        !props.providerError &&
        !props.providers.some((p) => p.ready) && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-dashed p-3 text-sm text-muted-foreground">{msg("No agents detected. If one is installed, the probe may have timed out.")}<Button
              size="xs"
              variant="ghost"
              aria-busy={refreshing}
              disabled={refreshing}
              onClick={() => void refresh()}
            >
              <RefreshIcon busy={refreshing} className="size-3" />{msg(" Refresh")}</Button>
          </div>
        )}
      {[true, false].map((installed) => {
        const list = props.providers.filter((p) => p.ready === installed);
        if (!list.length) return null;
        return (
          <section key={String(installed)} id={installed ? "installed" : "available-to-install"}>
            <div className="mb-3 flex items-center gap-2 px-1">
              <h2 className="text-settings-heading font-semibold">
                {installed ? msg("Installed") : msg("Available to install")}
              </h2>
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
                  {refreshing ? msg("Refreshing…") : msg("Refresh")}
                </Button>
              )}
            </div>
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/50 dark:bg-background shadow-xs">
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
                  runtime={runtimes.data?.[isAntigravity(p) ? "agy" : p.kind]}
                  reload={props.onReloadProviders}
                  notify={props.onToast}
                />
              ))}
            </div>
          </section>
        );
      })}
      <SettingsGroup title={msg("Local host")}>
        <SettingRow
          name="Check for agent CLI updates"
          detail={msg("Keep Hunklo-managed agents up to date and show updates for other installed agents in the status bar.")}
          value={settings.checkAgentCliUpdates}
          onSave={(v) => updateSettings({ checkAgentCliUpdates: v === "true" })}
        />
        <SettingRow
          name="Trust the folder when Hunklo starts an agent"
          value={settings.agentWorkspaceTrustEnabled}
          onSave={(v) =>
            updateSettings({ agentWorkspaceTrustEnabled: v === "true" })
          }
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
        <SettingRow
          name="Retry transient errors"
          value={settings.retry}
          onSave={(v) => updateSettings({ retry: v === "true" })}
        />
      </SettingsGroup>
      <SettingsGroup title={msg("Prompt cache timer")}
        description={msg("Claude caches your conversation between turns. The countdown shows how long your current cache may last.")}>
        <SettingRow
          name="Cache timer"
          detail={msg("Show a countdown in the sidebar after a Claude agent becomes idle.")}
          value={settings.promptCacheTimerEnabled}
          onSave={(v) =>
            updateSettings({ promptCacheTimerEnabled: v === "true" })
          }
        />
          <SettingRow
            name="Timer duration"
            disabled={!settings.promptCacheTimerEnabled}
            detail={msg("Match this to your provider’s cache TTL.")}
            value={String(settings.promptCacheTtlMs)}
            options={[
              ["300000", "5 minutes"],
              ["3600000", "1 hour"],
            ]}
            onSave={(v) => updateSettings({ promptCacheTtlMs: Number(v) })}
          />
      </SettingsGroup>
    </div>
  );
}
