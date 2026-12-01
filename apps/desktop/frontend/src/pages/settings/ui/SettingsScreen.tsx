import { AddCodingAgent } from "./AddCodingAgent";
import { cliAgents } from "../../../entities/provider/model/cli-agents";
import { useCallback, useEffect, useRef, useState } from "react";
import { ProviderModelField } from "../../../features/provider-picker/ui/ProviderModelField";
import { api, isKeylessProvider } from "../../../shared/api/client";
import {
  invalidateProviderModels,
  queryClient,
  queryKeys,
  modelControls,
  useProviderModelsQuery,
} from "../../../shared/api/query-client";
import { APP_COMMANDS, readCommandContext, resolveCommandTitle } from "../../../shared/commands";
import { useRouterStore } from "../../../shared/router/hash-router";
import { isMac, nativeWindow } from "../../../app/platform";
import { isCLIProvider, type Provider } from "../../../entities/provider/model/types";
import { providerBadgeMeta } from "../../../entities/session/model/types";
import {
  approvalModeInfo,
  availableModes,
  effortLabel,
  normalizeMode,
  type ApprovalMode,
} from "../../../entities/harness/model/types";
import type {
  EditorTarget,
  ThemeMode,
  UIPreferences,
} from "../../../entities/harness/model/ui-prefs";
import { useSettingsStore, type AppSettings, type MCPServer, type PermissionRule, type PermissionsSettings } from "../../../entities/settings/model/settings-store";
import { Icon, type IconName } from "../../../shared/ui/Icon";
import { Kbd } from "../../../shared/ui/Kbd";
import {
  Button,
  Chip,
  IconButton,
  ProviderBadge,
  SegmentedControl,
  Toggle,
} from "../../../shared/ui/Primitives";
import type { ShellColumn } from "../../../shared/ui/AppShell";

export type SettingsTab =
  | "general"
  | "appearance"
  | "notifications"
  | "keyboard"
  | "providers"
  | "harness"
  | "permissions"
  | "instructions"
  | "git";

const SET_NAV: Array<[string, Array<[SettingsTab, string, IconName]>]> = [
  [
    "App",
    [
      ["general", "General", "sliders"],
      ["appearance", "Appearance", "palette"],
      ["notifications", "Notifications", "bell"],
      ["keyboard", "Keyboard", "keyboard"],
    ],
  ],
  [
    "Agents",
    [
      ["providers", "Providers", "plug"],
      ["harness", "Harness defaults", "gauge"],
      ["permissions", "Permissions", "shield"],
      ["instructions", "Instructions & MCP", "file"],
    ],
  ],
  ["Git", [["git", "Git & review", "branch"]]],
];

const LOCAL_SHORTCUTS: Array<[string, string[], string[]?]> = [
  ["Send message", ["enter"]],
  ["Interrupt agent", ["esc"]],
  ["Commit", ["mod", "enter"]],
  ["Next / previous file", ["j"], ["k"]],
  ["Mark file viewed", ["v"]],
  ["Stage file", ["s"]],
  ["Filter files", ["/"]],
];

const apiPresets = [
  { name: "OpenRouter", baseURL: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY" },
  { name: "Ollama", baseURL: "http://localhost:11434/v1", keyEnv: "" },
  { name: "LM Studio", baseURL: "http://localhost:1234/v1", keyEnv: "" },
];

const emptyConnection = { name: "", baseURL: "", model: "", keyEnv: "", key: "" };

type ProviderHealth = {
  authMethods?: { id: string; name: string; terminal?: boolean }[];
  terminalOpened?: boolean;
  checking?: boolean;
  ok?: boolean;
  signInRequired?: boolean;
  detail?: string;
  executable?: string;
};

type MCPServerDraft = MCPServer & { argsText: string; envText: string };

function mcpServerDraft(server: MCPServer): MCPServerDraft {
  return {
    ...server,
    argsText: server.args.join("\n"),
    envText: Object.entries(server.env).map(([key, value]) => `${key}=${value}`).join("\n"),
  };
}

function shellArgument(value: string) {
  return /^[a-zA-Z0-9_./-]+$/.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'";
}

function cliLoginHint(p: Provider): { login: string; install: string } {
  const binary = p.binary || p.kind;
  const shellBinary = shellArgument(binary);
  if (p.kind === "acp") {
    const args = p.loginArgs ?? [];
    return { login: args.length ? [shellBinary, ...args.map(shellArgument)].join(" ") : "", install: "" };
  }
  if (p.kind === "claude") {
    return {
      login: `${shellBinary} auth login`,
      install: "npm install -g @anthropic-ai/claude-code",
    };
  }
  return {
    login: `${shellBinary} login`,
    install: "npm install -g @openai/codex",
  };
}

export type SettingsScreenProps = {
  active: boolean;
  initialTab: SettingsTab;
  repo: string;
  providers: Provider[];
  providersLoading?: boolean;
  providerId: string;
  providerError: string;
  uiPrefs: UIPreferences;
  layout: "unified" | "split";
  onBack: () => void;
  onOpenPalette: () => void;
  onUpdatePrefs: (patch: Partial<UIPreferences>) => void;
  onSetLayout: (layout: "unified" | "split") => void;
  onReloadProviders: () => Promise<Provider[]>;
  onUseProvider: (id: string) => void;
  onToast: (msg: string) => void;
};

export function useSettingsColumns(props: SettingsScreenProps): ShellColumn[] {
  const [tab, setTab] = useState<SettingsTab>(props.initialTab);
  const settings = useSettingsStore((s) => s.settings);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const harnessProvider = props.providers.find((provider) => provider.id === (settings.provider || props.providerId));
  const harnessModes = availableModes(harnessProvider);
  const harnessCatalog = useProviderModelsQuery(harnessProvider ?? null, Boolean(props.active && tab === "harness" && harnessProvider?.ready), "", props.repo);
  const harnessControls = modelControls(harnessProvider, harnessCatalog.data, "", settings.effort);
  const harnessEfforts = harnessControls.efforts;
  const [permissionDraft, setPermissionDraft] = useState<PermissionsSettings>(settings.permissions);
  const [permissionDirty, setPermissionDirty] = useState(false);
  const [mcpDrafts, setMcpDrafts] = useState<MCPServerDraft[]>(settings.mcpServers.map(mcpServerDraft));
  const [mcpDirty, setMcpDirty] = useState(false);
  const [addingAgent, setAddingAgent] = useState(false);
  const [argumentDrafts, setArgumentDrafts] = useState<Record<string, string>>({});
  const [addingProvider, setAddingProvider] = useState(false);
  const [customProviderDraft, setCustomProviderDraft] = useState(emptyConnection);
  const [expandedProvider, setExpandedProvider] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [healthById, setHealthById] = useState<Record<string, ProviderHealth>>({});
  const [awaitingSignInId, setAwaitingSignInId] = useState<string | null>(null);
  const [terminalSignInId, setTerminalSignInId] = useState<string | null>(null);
  const [binaryDrafts, setBinaryDrafts] = useState<Record<string, string>>({});
  const [apiKeyDrafts, setApiKeyDrafts] = useState<Record<string, string>>({});
  const [urlDrafts, setUrlDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const browserLogin = useRef<AbortController | null>(null);
  useEffect(() => () => browserLogin.current?.abort(), []);
  const [instructionFiles, setInstructionFiles] = useState<Array<{ name: string; path: string; exists: boolean; content: string }>>([]);
  const [instructionDrafts, setInstructionDrafts] = useState<Record<string, string>>({});
  const [instructionBusy, setInstructionBusy] = useState<string | null>(null);
  const [instructionError, setInstructionError] = useState("");
  const [instructionLoaded, setInstructionLoaded] = useState(false);

  useEffect(() => {
    setTab(props.initialTab);
  }, [props.initialTab]);

  useEffect(() => {
    if (props.active && tab === "permissions" && !permissionDirty) {
      setPermissionDraft(settings.permissions);
    }
  }, [props.active, tab, settings.permissions, permissionDirty]);

  useEffect(() => {
    if (props.active && tab === "instructions" && !mcpDirty) {
      setMcpDrafts(settings.mcpServers.map(mcpServerDraft));
    }
  }, [props.active, tab, settings.mcpServers, mcpDirty]);

  useEffect(() => {
    if (!props.active || tab !== "instructions" || !props.repo) return;
    let active = true;
    setInstructionLoaded(false);
    setInstructionError("");
    void api<Array<{ name: string; path: string; exists: boolean; content: string }>>("project/instructions", { repo: props.repo })
      .then((files) => {
        if (!active) return;
        setInstructionFiles(files);
        setInstructionDrafts(Object.fromEntries(files.map((file) => [file.path, file.content])));
        setInstructionLoaded(true);
      })
      .catch((error) => {
        if (active) {
          setInstructionError(error instanceof Error ? error.message : String(error));
          setInstructionLoaded(true);
        }
      });
    return () => { active = false; };
  }, [props.active, props.repo, tab]);

  useEffect(() => {
    if (props.active && props.initialTab === "providers" && props.providerId) {
      setExpandedProvider(props.providerId);
    }
  }, [props.active, props.initialTab, props.providerId]);

  const probeProvider = useCallback(
    async (p: Provider, silent = false) => {
      setHealthById((prev) => ({
        ...prev,
        [p.id]: { ...prev[p.id], checking: true },
      }));
      if (!silent) setCheckingId(p.id);
      try {
        const res = await api<ProviderHealth & {
          ok: boolean;
          signInRequired?: boolean;
          detail: string;
          executable?: string;
          models?: string[];
        }>("agent/check-provider", {
          agent: { providers: [p] },
        });
        setHealthById((prev) => ({
          ...prev,
          [p.id]: {
            ...res,
            checking: false,
            ok: res.ok,
            signInRequired: res.signInRequired,
            detail: res.detail,
            executable: res.executable,
          },
        }));
        if (res.signInRequired) {
          queryClient.setQueriesData({ queryKey: queryKeys.modelsByProvider(p.id) }, () => ({ models: [], signInRequired: true }));
          queryClient.setQueryData(queryKeys.models(p, "", props.repo), { models: [], signInRequired: true });
        } else if ((!isCLIProvider(p) && res.models?.length) || (p.kind === "acp" && res.ok)) {
          queryClient.setQueryData(queryKeys.models(p), {
            models: res.models || [],
            signInRequired: Boolean(res.signInRequired),
          });
        }
        if (!silent) {
          props.onToast(res.ok ? `${p.name}: OK` : `${p.name}: ${res.detail}`);
          await props.onReloadProviders();
        }
        return res;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setHealthById((prev) => ({
          ...prev,
          [p.id]: { checking: false, ok: false, detail: msg },
        }));
        if (!silent) props.onToast(msg);
        return null;
      } finally {
        if (!silent) setCheckingId(null);
      }
    },
    [props.onReloadProviders, props.onToast, props.repo],
  );

  const probedRef = useRef(new Set<string>());

  useEffect(() => {
    if (!props.active || tab !== "providers" || !props.providers.length) return;
    for (const p of props.providers) {
      if (isCLIProvider(p) && !probedRef.current.has(p.id)) {
        probedRef.current.add(p.id);
        void probeProvider(p, true);
      }
    }
  }, [props.active, tab, props.providers, probeProvider]);

  useEffect(() => {
    if (!awaitingSignInId || awaitingSignInId !== terminalSignInId) return;
    const target = props.providers.find((p) => p.id === awaitingSignInId);
    if (!target) return;
    let alive = true;
    let checking = false;

    const checkNow = async () => {
      if (!alive || checking) return;
      checking = true;
      const res = await probeProvider(target, true);
      checking = false;
      if (!alive) return;
      if (res?.ok) {
        setAwaitingSignInId(null);
        setTerminalSignInId(null);
        await props.onReloadProviders();
        invalidateProviderModels(target.id);
        props.onToast(`${target.name} signed in and ready`);
      }
    };

    const onFocus = () => void checkNow();
    const timer = window.setInterval(onFocus, 4000);
    window.addEventListener("focus", onFocus);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [awaitingSignInId, terminalSignInId, props.providers, probeProvider, props.onReloadProviders, props.onToast]);

  useEffect(() => {
    if (!props.active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        const target = e.target as HTMLElement | null;
        if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
        props.onBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.active, props.onBack]);

  function updateHarness(patch: Partial<AppSettings>) {
    const next = { ...patch };
    if (next.mode) next.mode = normalizeMode(next.mode, harnessProvider);
    void updateSettings(next);
  }

  function updatePermissions(patch: Partial<PermissionsSettings>) {
  setPermissionDraft((draft) => ({ ...draft, ...patch }));
  setPermissionDirty(true);
  }

  function updateRule(index: number, patch: Partial<PermissionRule>) {
    updatePermissions({
      rules: permissionDraft.rules.map((rule, position) => position === index ? { ...rule, ...patch } : rule),
    });
  }

  function updateMCPServer(index: number, patch: Partial<MCPServerDraft>) {
    setMcpDrafts((drafts) => drafts.map((server, position) => position === index ? { ...server, ...patch } : server));
    setMcpDirty(true);
  }

  function parseEnvironment(raw: string): Record<string, string> {
    const entries = raw.split("\n").flatMap((line): Array<[string, string]> => {
      if (line.trim() === "") return [];
      const separator = line.indexOf("=");
      if (separator < 0) return [];
      const key = line.slice(0, separator).trim();
      const value = line.slice(separator + 1);
      return key === "" ? [] : [[key, value]];
    });
    return Object.fromEntries(entries);
  }

  async function savePermissionDraft() {
    if (permissionDraft.rules.some((rule) => !rule.pattern.trim() || !rule.tool.trim())) {
      props.onToast("Enter a pattern and tool for each permission rule");
      return;
    }
    if (!await updateSettings({ permissions: permissionDraft })) return;
    setPermissionDirty(false);
    props.onToast("Permissions saved");
  }

  async function saveMCPDrafts() {
    if (mcpDrafts.some((server) => !server.name.trim() || !server.command.trim())) {
      props.onToast("Enter a name and command for each MCP server");
      return;
    }
    const servers = mcpDrafts.map(({ argsText, envText, ...server }) => ({
      ...server,
      args: argsText === "" ? [] : argsText.split("\n"),
      env: parseEnvironment(envText),
    }));
    if (!await updateSettings({ mcpServers: servers })) return;
    setMcpDirty(false);
    props.onToast("MCP servers saved");
  }

  async function saveInstruction(path: string) {
    setInstructionBusy(path);
    setInstructionError("");
    try {
      const saved = await api<{ name: string; path: string; exists: boolean; content: string }>("project/instructions/save", {
        repo: props.repo,
        path,
        text: instructionDrafts[path] || "",
      });
      setInstructionFiles((files) => files.map((file) => file.path === path ? saved : file));
      setInstructionDrafts((drafts) => ({ ...drafts, [path]: saved.content }));
      props.onToast(`${path} saved`);
    } catch (error) {
      setInstructionError(error instanceof Error ? error.message : String(error));
    } finally {
      setInstructionBusy(null);
    }
  }

  async function setNotification(key: "notifyApproval" | "notifyDone", checked: boolean) {
    if (checked) {
      try {
        const authorized = await api<boolean>("notifications/authorize");
        if (!authorized) {
          props.onToast("Allow notifications in system settings to receive alerts");
          props.onUpdatePrefs({ [key]: false });
          return;
        }
      } catch (error) {
        props.onToast(error instanceof Error ? error.message : String(error));
        props.onUpdatePrefs({ [key]: false });
        return;
      }
    }
    props.onUpdatePrefs({ [key]: checked });
  }

  async function signInProvider(p: Provider, terminal = false, method?: string) {
    if (awaitingSignInId || browserLogin.current) return;
    setExpandedProvider(p.id);
    setAwaitingSignInId(p.id);
    const controller = new AbortController();
    browserLogin.current = controller;
    try {
      if (terminal) {
        await api("agent/sign-in", { agent: { providers: [p] } }, controller.signal);
        if (controller.signal.aborted) return;
        browserLogin.current = null;
        setTerminalSignInId(p.id);
        return;
      }
      const result = await api<ProviderHealth>("agent/browser-sign-in", { provider: p.id, authMethod: method }, controller.signal);
      if (controller.signal.aborted) return;
      if (result.terminalOpened) {
        setTerminalSignInId(p.id);
        browserLogin.current = null;
        return;
      }
      setHealthById((prev) => ({ ...prev, [p.id]: result }));
      if (result.ok) {
        invalidateProviderModels(p.id);
        await props.onReloadProviders();
        props.onToast(`${p.name} signed in`);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const detail = error instanceof Error ? error.message : String(error);
        setHealthById((prev) => ({ ...prev, [p.id]: { ...prev[p.id], ok: false, detail } }));
      }
    } finally {
      if (browserLogin.current === controller) {
        browserLogin.current = null;
        setAwaitingSignInId(null);
      }
    }
  }

  function cancelSignIn() {
    browserLogin.current?.abort();
    browserLogin.current = null;
    setAwaitingSignInId(null);
    setTerminalSignInId(null);
  }

  async function saveInlineProvider(p: Provider, overrides: Partial<Provider>, apiKey?: string) {
    setSavingId(p.id);
    try {
      const updated = props.providers.map((item) =>
        item.id === p.id ? { ...item, ...overrides } : item,
      );
      const keys: Record<string, string> = {};
      if (apiKey && apiKey.trim()) keys[p.id] = apiKey.trim();
      await api("agent/configure", { agent: { providers: updated, keys } });
      if (apiKey) setApiKeyDrafts((prev) => ({ ...prev, [p.id]: "" }));
      const reloaded = await props.onReloadProviders();
      const fresh = reloaded.find((item) => item.id === p.id) || { ...p, ...overrides };
      invalidateProviderModels(fresh.id);
      await probeProvider(fresh);
    } catch (e) {
      props.onToast(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingId(null);
    }
  }

  async function selectDefaultModel(p: Provider, model: string) {
    try {
      const updated = props.providers.map((item) =>
        item.id === p.id ? { ...item, model } : item,
      );
      await api("agent/configure", { agent: { providers: updated } });
      await props.onReloadProviders();
      props.onToast(`${p.name} default model set to ${model || "CLI default"}`);
    } catch (e) {
      props.onToast(e instanceof Error ? e.message : String(e));
    }
  }

  async function addCodingAgent(p: Provider) {
    setSavingId(p.id);
    try {
      probedRef.current.add(p.id);
      await api("agent/configure", { agent: { providers: [...props.providers, p] } });
      const fresh = await props.onReloadProviders();
      setExpandedProvider(p.id);
      setAddingAgent(false);
      await probeProvider(fresh.find((item) => item.id === p.id) || p, true);
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : String(error));
    } finally {
      setSavingId(null);
    }
  }

  async function saveCustomProvider() {
    const name = customProviderDraft.name.trim();
    const baseURL = customProviderDraft.baseURL.trim();
    if (!name || !baseURL) {
      props.onToast("Enter a provider name and API base URL");
      return;
    }
    const id = `compatible-${crypto.randomUUID()}`;
    const provider: Provider = {
      id,
      name,
      kind: "openai-compatible",
      binary: "",
      model: customProviderDraft.model.trim(),
      baseURL,
      keyEnv: customProviderDraft.keyEnv.trim(),
      ready: false,
    };
    setSavingId(id);
    try {
      const providers = [...props.providers, provider];
      const keys = customProviderDraft.key.trim() ? { [id]: customProviderDraft.key.trim() } : {};
      await api("agent/configure", { agent: { providers, keys } });
      const reloaded = await props.onReloadProviders();
      const fresh = reloaded.find((item) => item.id === id) || provider;
      setExpandedProvider(id);
      setAddingProvider(false);
      setCustomProviderDraft(emptyConnection);
      await probeProvider(fresh);
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : String(error));
    } finally {
      setSavingId(null);
    }
  }

  async function removeCustomProvider(provider: Provider) {
    try {
      await api("agent/configure", { agent: { providers: props.providers.filter((item) => item.id !== provider.id) } });
      if (settings.provider === provider.id) void updateSettings({ provider: "" });
      setExpandedProvider(null);
      await props.onReloadProviders();
      props.onToast(`${provider.name} removed`);
    } catch (error) {
      props.onToast(error instanceof Error ? error.message : String(error));
    }
  }

  const cliProviders = props.providers.filter(isCLIProvider);
  const apiProviders = props.providers.filter((p) => !cliProviders.includes(p));

  const renderProviderRow = (p: Provider) => {
    const meta = providerBadgeMeta(p);
    const open = expandedProvider === p.id;
    const isCli = cliProviders.includes(p);
    const health = healthById[p.id];
    const waitingSignIn = awaitingSignInId === p.id;
    const hints = cliLoginHint(health?.executable ? { ...p, binary: health.executable } : p);
    const canUse = p.ready && (isCli ? health?.ok === true : health?.ok !== false);
    const keyless = isKeylessProvider(p);
    const acp = p.kind === "acp";
    const preset = acp && cliAgents.find((item) => item.name === p.name || item.binary === p.binary);
    const command = p.ready ? hints.login : hints.install;

    let chipTone: "green" | "amber" | "accent" | "red" | "default" = "red";
    let chipLabel = "Not configured";
    if (isCli) {
      if (health?.checking) {
        chipTone = "default";
        chipLabel = "Checking…";
      } else if (health?.ok) {
        chipTone = "green";
        chipLabel = p.kind === "fake" ? "Ready" : acp ? "Connected" : "Signed in";
      } else if (health?.signInRequired) {
        chipTone = "amber";
        chipLabel = "Sign in required";
      } else if (p.ready && health?.ok === false) {
        chipTone = "amber";
        chipLabel = "Check connection";
      } else if (p.ready) {
        chipTone = "green";
        chipLabel = "Installed";
      } else {
        chipTone = "red";
        chipLabel = "Not installed";
      }
    } else {
      if (health?.ok === false) {
        chipLabel = "Connection failed";
      } else if (p.hasKey || keyless || p.ready) {
        chipTone = p.ready ? "green" : "amber";
        chipLabel = p.ready ? "Ready" : "Choose model";
      } else {
        chipTone = "amber";
        chipLabel = "Key needed";
      }
    }

    const subtitle = isCli
      ? health?.executable || p.binary || p.kind
      : p.baseURL || p.model || p.kind;
    return (
      <div key={p.id}>
        <div className="pv-row">
          <ProviderBadge brand={meta.brand} mono={meta.mono} tint={meta.tint} size="lg" />
          <div className="grow">
            <div className="nm">
              {p.name}
              <Chip tone={chipTone}>{chipLabel}</Chip>
              <Chip>{meta.kindLabel}</Chip>
            </div>
            <div className="dt">{subtitle}</div>
          </div>
          {isCli && p.kind !== "fake" && p.ready && !health?.ok && !health?.checking ? (
            <Button size="sm" variant="primary" disabled={Boolean(awaitingSignInId)} onClick={() => {
              setExpandedProvider(p.id);
              if (!acp) void signInProvider(p);
              else if (health?.authMethods?.length === 1) void signInProvider(p, false, health.authMethods[0].id);
              else if (!health?.authMethods?.length && nativeWindow && p.loginArgs?.length) void signInProvider(p, true);
            }}>
              {waitingSignIn ? "Signing in…" : p.kind === "codex" ? "Connect ChatGPT" : acp ? "Connect" : "Connect Claude"}
            </Button>
          ) : !isCli && !p.hasKey && !keyless ? (
            <Button size="sm" onClick={() => setExpandedProvider(p.id)}>Connect</Button>
          ) : !p.ready && isCli ? (
            <Button size="sm" onClick={() => setExpandedProvider(p.id)}>Set up</Button>
          ) : (
            <Button size="sm" variant="ghost" disabled={checkingId === p.id || health?.checking} onClick={() => void probeProvider(p)}>
              {health?.checking ? "Checking…" : "Check"}
            </Button>
          )}
          <IconButton
            icon={open ? "chevUp" : "chevDown"}
            size="sm"
            tip={`${open ? "Hide" : "Show"} ${p.name} settings`}
            aria-expanded={open}
            onClick={() => setExpandedProvider(open ? null : p.id)}
          />
        </div>
        {open && (
          <div className="pv-detail skel-pv-detail">
            {waitingSignIn && (
              <div className="cli-waiting">
                <Icon name="clock" size={14} />
                <span className="grow" role="status">Complete {p.name} sign-in in {terminalSignInId === p.id ? "Terminal" : p.kind === "acp" ? "the agent’s sign-in flow" : "your browser"}.</span>
                <Button size="sm" variant="ghost" onClick={cancelSignIn}>
                  Cancel
                </Button>
              </div>
            )}

            {health?.detail && !health.ok && !waitingSignIn && (
              <div
                className="settings-status" style={{ background: health.signInRequired ? "var(--amber-soft)" : "var(--red-soft)", color: health.signInRequired ? "var(--amber)" : "var(--red)" }}
              >
                {health.detail}
              </div>
            )}

            {isCli ? (
              <>
                {acp && p.ready && !waitingSignIn && health?.authMethods?.map((method) => (
                  <Button key={method.id} size="sm" disabled={Boolean(awaitingSignInId)} onClick={() => void signInProvider(p, false, method.id)}>{method.name}</Button>
                ))}
                {acp && p.ready && !health?.ok && !health?.authMethods?.length && !command && <p>Sign in with the agent’s CLI, then check the connection.</p>}
                {!acp && p.ready && !waitingSignIn && health?.ok && (
                  <div className="provider-account">
                    <span><Icon name="check" size={14} />Signed in with {p.name}</span>
                    <Button size="sm" variant="ghost" disabled={Boolean(awaitingSignInId)} onClick={() => void signInProvider(p)}>Switch account</Button>
                  </div>
                )}
                <details className="provider-cli-options" open={!p.ready || (acp && !health?.ok && !health?.authMethods?.length) || undefined}>
                  <summary>{p.ready ? "CLI settings and terminal sign-in" : "Install or locate CLI"}</summary>
                  {preset && <div className="provider-guide"><a href={preset.guide} target="_blank" rel="noreferrer">Installation guide for {preset.name} ↗</a></div>}
                  {command && <div className="cli-cmd-box">
                    <code>{command}</code>
                    <Button size="sm" variant="ghost" onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(command);
                        props.onToast("Command copied");
                      } catch { props.onToast("Select and copy the command"); }
                    }}><Icon name="copy" size={12} />Copy</Button>
                    {p.ready && nativeWindow && <Button size="sm" disabled={Boolean(awaitingSignInId)} onClick={() => void signInProvider(p, true)}>Open Terminal</Button>}
                  </div>}
                <div className="field">
                  <label htmlFor={`binary-${p.id}`}>Binary path</label>
                  <div className="action-group">
                    <input
                      className="text-input mono fill-space"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      id={`binary-${p.id}`}
                      value={binaryDrafts[p.id] ?? p.binary ?? ""}
                      placeholder="Command or absolute path"
                      onChange={(e) =>
                        setBinaryDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                    />
                    <Button
                      size="sm"
                      disabled={savingId === p.id}
                      onClick={() =>
                        void saveInlineProvider(p, {
                          binary: (binaryDrafts[p.id] ?? p.binary ?? "").trim() || p.binary,
                          ...(acp ? { args: (argumentDrafts[p.id] ?? p.args?.join("\n") ?? "").split("\n").filter(Boolean) } : {}),
                        })
                      }
                    >
                      {savingId === p.id ? "Checking…" : "Save & check"}
                    </Button>
                  </div>
                </div>
                {acp && <label className="field"><span>Launch arguments · one per line</span><textarea rows={2} className="text-input mono" value={argumentDrafts[p.id] ?? p.args?.join("\n") ?? ""} onChange={(event) => setArgumentDrafts((prev) => ({ ...prev, [p.id]: event.target.value }))} /></label>}
                </details>
              </>
            ) : (
              <>
                <div className="field">
                  <label htmlFor={`api-key-${p.id}`}>{keyless ? "API key (optional for localhost)" : "API key"}{p.keyEnv && <small> · {p.keyEnv}</small>}</label>
                  <div className="action-group">
                    <input
                      className="text-input mono fill-space"
                      type="password"
                      autoComplete="off"
                      id={`api-key-${p.id}`}
                      value={apiKeyDrafts[p.id] ?? ""}
                      placeholder={p.hasKey ? "Key configured · paste to replace" : "Paste API key"}
                      onChange={(e) =>
                        setApiKeyDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                    />
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={savingId === p.id}
                      onClick={() =>
                        void saveInlineProvider(
                          p,
                          p.kind === "openai-compatible"
                            ? { baseURL: (urlDrafts[p.id] ?? p.baseURL ?? "").trim() }
                            : {},
                          apiKeyDrafts[p.id],
                        )
                      }
                    >
                      {savingId === p.id ? "Testing…" : "Save & test"}
                    </Button>
                  </div>
                </div>
                {p.kind === "openai-compatible" && (
                  <div className="field">
                    <label htmlFor={`api-url-${p.id}`}>Base URL</label>
                    <input
                      className="text-input mono full-width"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      id={`api-url-${p.id}`}
                      value={urlDrafts[p.id] ?? p.baseURL ?? ""}
                      placeholder="https://openrouter.ai/api/v1"
                      onChange={(e) =>
                        setUrlDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                    />
                  </div>
                )}
              </>
            )}

            {((isCli && health?.ok) || (!isCli && (p.hasKey || keyless || p.ready))) && (
              <ProviderModelField provider={p} onModel={(model) => void selectDefaultModel(p, model)} />
            )}
            <div className="provider-actions">
              <Button size="sm" variant="primary" disabled={!canUse || Boolean(awaitingSignInId)} onClick={() => props.onUseProvider(p.id)}>Use provider</Button>
              {(acp || p.kind === "openai-compatible") && <Button size="sm" variant="ghost" onClick={() => void removeCustomProvider(p)}>Remove</Button>}
            </div>
          </div>
        )}
      </div>
    );
  };

  const navCol: ShellColumn = {
    id: "settings-nav",
    kind: "side",
    width: 232,
    toolbar: (
      <>
        <IconButton icon="arrowLeft" tip="Back" shortcut="esc" onClick={props.onBack} />
        <span className="toolbar-title">Settings</span>
        <div className="tb-spacer" />
      </>
    ),
    body: (
      <div className="set-nav scroll">
        {SET_NAV.map(([section, items]) => (
          <div key={section}>
            <div className="sec">{section}</div>
            {items.map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                className={`nav-item ${tab === id ? "on" : ""}`}
                onClick={() => {
                  setTab(id);
                  setAddingAgent(false);
                  setAddingProvider(false);
                  useRouterStore.getState().navigate({ screen: "settings", tab: id }, { replace: true });
                }}
              >
                <Icon name={icon} size={16} />
                <span className="grow">{label}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    ),
  };

  const mainCol: ShellColumn = {
    id: "settings-main",
    kind: "main",
    toolbar: (
      <>
        <div className="tb-spacer" />
        <button
          type="button"
          className="search-trigger nd"
          onClick={props.onOpenPalette}
          aria-label="Search settings"
        >
          <Icon name="search" size={14} />
          <span>Search settings</span>
          <Kbd keys={["mod", "K"]} />
        </button>
      </>
    ),
    body: (
      <div className="set-body scroll">
        <div className="set-inner">
          {tab === "providers" && (
            <>
              <h1>Providers</h1>
              <p className="lead">
                Use your own CLI subscriptions or API keys. Keys live in memory only and are
                cleared when Hunklo quits.
              </p>
              {props.providerError && (
                <div
                  role="alert"
                  className="settings-error"
                >
                  {props.providerError}
                </div>
              )}

              {addingAgent ? <AddCodingAgent busy={Boolean(savingId)} onAdd={(p) => void addCodingAgent(p)} onCancel={() => setAddingAgent(false)} /> : addingProvider ? (
                <div className="set-group">
                  <div className="section-heading-row">
                    <h2>OpenAI-compatible connection</h2>
                    <Button size="sm" variant="ghost" onClick={() => { setCustomProviderDraft(emptyConnection); setAddingProvider(false); }}>Cancel</Button>
                  </div>
                  <div className="set-list set-list-stack">
                    <label className="provider-add-field"><span>Service</span><select className="text-input" aria-label="Connection preset" value={apiPresets.find((item) => item.baseURL === customProviderDraft.baseURL)?.name || ""} onChange={(event) => {
                      const preset = apiPresets.find((item) => item.name === event.target.value);
                      setCustomProviderDraft({ ...emptyConnection, ...preset });
                    }}><option value="">Custom endpoint</option>{apiPresets.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>
                    <label className="provider-add-field"><span>Name</span><input className="text-input" value={customProviderDraft.name} onChange={(event) => setCustomProviderDraft((draft) => ({ ...draft, name: event.target.value }))} autoComplete="off" /></label>
                    <label className="provider-add-field"><span>API base URL</span><input className="text-input mono" value={customProviderDraft.baseURL} onChange={(event) => setCustomProviderDraft((draft) => ({ ...draft, baseURL: event.target.value }))} placeholder="https://openrouter.ai/api/v1" spellCheck={false} autoComplete="url" /></label>
                    <label className="provider-add-field"><span>Default model</span><input className="text-input mono" value={customProviderDraft.model} onChange={(event) => setCustomProviderDraft((draft) => ({ ...draft, model: event.target.value }))} placeholder="Optional" spellCheck={false} /></label>
                    <label className="provider-add-field"><span>API key environment variable</span><input className="text-input mono" value={customProviderDraft.keyEnv} onChange={(event) => setCustomProviderDraft((draft) => ({ ...draft, keyEnv: event.target.value }))} placeholder="Optional" spellCheck={false} autoComplete="off" /></label>
                    <label className="provider-add-field"><span>API key <small>Kept in memory for this app run.</small></span><input className="text-input mono" type="password" value={customProviderDraft.key} onChange={(event) => setCustomProviderDraft((draft) => ({ ...draft, key: event.target.value }))} autoComplete="new-password" /></label>
                    <div className="provider-add-actions"><Button variant="primary" disabled={savingId !== null} onClick={() => void saveCustomProvider()}>{savingId ? "Saving and testing…" : "Save and test"}</Button></div>
                  </div>
                </div>
              ) : props.providersLoading ? (
                <div className="set-group">
                  <h2>Coding agents</h2>
                  <div className="set-list">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="pv-row">
                        <span className="skel skel-agent-icon" />
                        <div className="grow skel-stack settings-field-gap">
                          <span className="skel skel-agent-title" />
                          <span className="skel skel-agent-description" />
                        </div>
                        <span className="skel skel-agent-action" />
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  <div className="set-group">
                      <h2>Coding agents</h2>
                      <div className="set-list">{cliProviders.map(renderProviderRow)}</div>
                      <Button variant="ghost" className="section-action" onClick={() => setAddingAgent(true)}><Icon name="plus" size={14} />Add coding agent</Button>
                  </div>
                  <div className="set-group">
                    <h2>API &amp; local</h2>
                    <div className="set-list">{apiProviders.map(renderProviderRow)}</div>
                    <Button
                      variant="ghost"
                      className="section-action"
                      onClick={() => { setCustomProviderDraft(emptyConnection); setAddingProvider(true); }}
                    >
                      <Icon name="plus" size={14} />
                      Add OpenAI-compatible provider
                    </Button>
                  </div>
                </>
              )}
            </>
          )}

          {tab === "harness" && (
            <>
              <h1>Harness defaults</h1>
              <p className="lead">
                Applies to new threads.
              </p>

              <div className="set-group">
                <h2>New threads</h2>
                <div className="set-list">
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Permissions</div>
                      <div className="d">{approvalModeInfo(normalizeMode(settings.mode, harnessProvider), harnessProvider).desc}</div>
                    </div>
                    <SegmentedControl<ApprovalMode>
                      value={normalizeMode(settings.mode, harnessProvider)}
                      options={harnessModes.map((mode) => ({ value: mode, label: approvalModeInfo(mode, harnessProvider).name }))}
                      onChange={(mode) => updateHarness({ mode })}
                    />
                  </div>
                  {harnessEfforts.length > 0 && (
                    <div className="set-row">
                      <div className="grow"><div className="t">Reasoning effort</div><div className="d">Available for {harnessControls.model || harnessProvider?.name || "the selected provider"}.</div></div>
                      <div role="group" aria-label="Default reasoning effort">
                        <SegmentedControl value={harnessControls.effort || ""}
                          options={harnessEfforts.map(({ reasoningEffort }) => ({ value: reasoningEffort, label: effortLabel(reasoningEffort) }))}
                          onChange={(effort) => updateHarness({ effort })} />
                      </div>
                    </div>
                  )}
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Run in a new worktree</div>
                      <div className="d">
                        Each thread gets <span className="inline-code">hunklo/task-…</span>{" "}
                        branched from current HEAD.
                      </div>
                    </div>
                    <Toggle
                      checked={settings.worktree}
                      onChange={(worktree) => updateHarness({ worktree })}
                      label="Run in a new worktree"
                    />
                  </div>
                  <div className="set-row">
                    <div className="grow"><div className="t">Retry transient errors</div><div className="d">Retry temporary provider failures up to two times.</div></div>
                    <Toggle checked={settings.retry} onChange={(retry) => updateHarness({ retry })} label="Retry transient errors" />
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === "permissions" && (
            <>
              <h1>Permissions</h1>
              <p className="lead">Choose which actions agents can take without asking. Available modes depend on the selected provider.</p>

              <div className="set-group">
                <h2>Permissions for new threads</h2>
                <div className="mode-grid">
                  {harnessModes.map((key) => {
                    const info = approvalModeInfo(key, harnessProvider);
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={normalizeMode(settings.mode, harnessProvider) === key}
                        className={`mode-card ${normalizeMode(settings.mode, harnessProvider) === key ? "on" : ""}`}
                        onClick={() => updateHarness({ mode: key })}
                      >
                        <span className="h">
                          <Icon name={info.icon} size={14} />
                          {info.name}
                          {key === "full" && (
                            <Chip tone="red" className="ml-auto">
                              risky
                            </Chip>
                          )}
                        </span>
                        <span className="d">{info.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="set-group">
                <h2>Tool defaults</h2>
                <div className="set-list set-list-stack">
                  <label className="permission-tools-field">
                    <span>Allowed without asking</span>
                    <small>Enter one tool name per line.</small>
                    <textarea
                      className="instruction-editor permission-tools-editor"
                      value={permissionDraft.allowedTools.join("\n")}
                      onChange={(event) => updatePermissions({ allowedTools: event.target.value.split("\n").map((tool) => tool.trim()).filter(Boolean) })}
                      spellCheck={false}
                    />
                  </label>
                  <label className="permission-tools-field">
                    <span>Always blocked</span>
                    <small>Blocked tools remain blocked in every mode.</small>
                    <textarea
                      className="instruction-editor permission-tools-editor"
                      value={permissionDraft.disallowedTools.join("\n")}
                      onChange={(event) => updatePermissions({ disallowedTools: event.target.value.split("\n").map((tool) => tool.trim()).filter(Boolean) })}
                      spellCheck={false}
                    />
                  </label>
                </div>
              </div>

              <div className="set-group">
                <div className="section-heading-row">
                  <h2>Rules</h2>
                  <Button size="sm" variant="ghost" onClick={() => updatePermissions({ rules: [...permissionDraft.rules, { pattern: "", tool: "Bash", action: "allow", scope: "project", project: props.repo }] })}>
                    <Icon name="plus" size={14} /> Add rule
                  </Button>
                </div>
                <div className="set-list permission-rules">
                  {permissionDraft.rules.length === 0 ? (
                    <div className="set-row"><div className="d">No permission rules</div></div>
                  ) : permissionDraft.rules.map((rule, index) => (
                    <div className="permission-rule" key={index}>
                      <input className="text-input mono" aria-label="Rule pattern" placeholder="Command or path pattern" value={rule.pattern} onChange={(event) => updateRule(index, { pattern: event.target.value })} />
                      <input className="text-input" aria-label="Tool" value={rule.tool} onChange={(event) => updateRule(index, { tool: event.target.value })} />
                      <select className="select" aria-label="Rule action" value={rule.action} onChange={(event) => updateRule(index, { action: event.target.value as PermissionRule["action"] })}>
                        <option value="allow">Allow</option>
                        <option value="deny">Deny</option>
                        <option value="ask">Ask</option>
                      </select>
                      <select className="select" aria-label="Rule scope" value={rule.scope} onChange={(event) => {
                        const scope = event.target.value as PermissionRule["scope"];
                        updateRule(index, { scope, project: scope === "project" ? props.repo : "" });
                      }}>
                        <option value="project">Project</option>
                        <option value="all">All projects</option>
                      </select>
                      <input className="text-input" aria-label="Provider" placeholder="Any provider" value={rule.provider || ""} onChange={(event) => updateRule(index, { provider: event.target.value || undefined })} />
                      <button type="button" className="ib sm" aria-label="Remove rule" onClick={() => updatePermissions({ rules: permissionDraft.rules.filter((_, position) => position !== index) })}><Icon name="trash" size={14} /></button>
                    </div>
                  ))}
                </div>
              </div>
              <div className="permission-save"><Button variant="primary" disabled={!permissionDirty} onClick={() => void savePermissionDraft()}>Save permission settings</Button></div>
            </>
          )}

          {tab === "instructions" && (
            <>
              <h1>Instructions &amp; MCP</h1>
              <p className="lead">Project instruction files are read from the selected repository root.</p>
              {!props.repo ? (
                <div className="set-group"><div className="set-list"><div className="set-row"><div className="t">Open a project to edit its instructions</div></div></div></div>
              ) : instructionError ? (
                <div className="set-error" role="alert">{instructionError}</div>
              ) : !instructionLoaded ? (
                <div className="set-group"><div className="set-list"><div className="set-row"><div className="t">Loading project instructions…</div></div></div></div>
              ) : (
                <div className="set-group">
                  <h2>Instruction files</h2>
                  {instructionFiles.map((file) => (
                    <section className="instruction-file" key={file.path} aria-labelledby={`instruction-${file.path}`}>
                      <div className="instruction-file-head">
                        <div>
                          <h3 id={`instruction-${file.path}`}>{file.name}</h3>
                          <p>{file.exists ? "Project root" : "Not found · save to create"}</p>
                        </div>
                        <Button size="sm" disabled={instructionBusy !== null} onClick={() => void saveInstruction(file.path)}>
                          {instructionBusy === file.path ? "Saving…" : "Save"}
                        </Button>
                      </div>
                      <textarea
                        className="instruction-editor"
                        value={instructionDrafts[file.path] || ""}
                        onChange={(event) => setInstructionDrafts((drafts) => ({ ...drafts, [file.path]: event.target.value }))}
                        spellCheck={false}
                        aria-label={`${file.name} contents`}
                      />
                    </section>
                  ))}
                </div>
              )}
              <div className="set-group">
                <div className="section-heading-row">
                  <h2>MCP servers</h2>
                  <Button size="sm" variant="ghost" onClick={() => {
                    setMcpDrafts((drafts) => [...drafts, mcpServerDraft({ name: "", command: "", args: [], env: {}, enabled: true })]);
                    setMcpDirty(true);
                  }}>
                    <Icon name="plus" size={14} /> Add server
                  </Button>
                </div>
                {mcpDrafts.length === 0 ? (
                  <div className="set-list"><div className="set-row"><div className="d">No MCP servers configured</div></div></div>
                ) : mcpDrafts.map((server, index) => (
                  <section className="mcp-server" key={index}>
                    <div className="mcp-server-head">
                      <input className="text-input" aria-label="Server name" placeholder="Name" value={server.name} onChange={(event) => updateMCPServer(index, { name: event.target.value })} />
                      <input className="text-input mono" aria-label="Server command" placeholder="Command" value={server.command} onChange={(event) => updateMCPServer(index, { command: event.target.value })} />
                      <Toggle checked={server.enabled} onChange={(enabled) => updateMCPServer(index, { enabled })} label={`Enable ${server.name || "MCP server"}`} />
                      <button type="button" className="ib sm" aria-label="Remove server" onClick={() => {
                        setMcpDrafts((drafts) => drafts.filter((_, position) => position !== index));
                        setMcpDirty(true);
                      }}><Icon name="trash" size={14} /></button>
                    </div>
                    <div className="mcp-server-fields">
                      <label>
                        <span>Arguments</span>
                        <textarea className="instruction-editor" aria-label="Server arguments" value={server.argsText} onChange={(event) => updateMCPServer(index, { argsText: event.target.value })} spellCheck={false} />
                      </label>
                      <label>
                        <span>Environment</span>
                        <textarea className="instruction-editor" aria-label="Server environment" placeholder="KEY=value" value={server.envText} onChange={(event) => updateMCPServer(index, { envText: event.target.value })} spellCheck={false} />
                      </label>
                    </div>
                  </section>
                ))}
                <div className="permission-save"><Button variant="primary" disabled={!mcpDirty} onClick={() => void saveMCPDrafts()}>Save MCP settings</Button></div>
              </div>
            </>
          )}

          {tab === "notifications" && (
            <>
              <h1>Notifications</h1>
              <p className="lead">Show system alerts when Hunklo is outside the foreground.</p>
              <div className="set-group">
                <div className="set-list">
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Approval needed</div>
                      <div className="d">Alert when an agent is waiting for your decision.</div>
                    </div>
                    <Toggle checked={props.uiPrefs.notifyApproval} onChange={(checked) => void setNotification("notifyApproval", checked)} label="Approval notifications" />
                  </div>
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Turn completed</div>
                      <div className="d">Alert when an agent finishes a turn.</div>
                    </div>
                    <Toggle checked={props.uiPrefs.notifyDone} onChange={(checked) => void setNotification("notifyDone", checked)} label="Turn completion notifications" />
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === "appearance" && (
            <>
              <h1>Appearance</h1>
              <p className="lead">
                Theme and diff layout apply immediately.
              </p>
              <div className="set-group">
                <div className="set-list">
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Theme</div>
                    </div>
                    <SegmentedControl<ThemeMode>
                      value={props.uiPrefs.themeMode}
                      options={[
                        { value: "dark", label: "Dark" },
                        { value: "light", label: "Light" },
                        { value: "system", label: "System" },
                      ]}
                      onChange={(themeMode) => props.onUpdatePrefs({ themeMode })}
                    />
                  </div>
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Default diff view</div>
                    </div>
                    <SegmentedControl
                      value={props.layout}
                      options={[
                        { value: "split", label: "Split" },
                        { value: "unified", label: "Unified" },
                      ]}
                      onChange={props.onSetLayout}
                    />
                  </div>
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Wrap long lines</div>
                    </div>
                    <Toggle
                      checked={props.uiPrefs.wrapLines}
                      onChange={(wrapLines) => props.onUpdatePrefs({ wrapLines })}
                      label="Wrap long lines"
                    />
                  </div>
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Code font size</div>
                    </div>
                    <SegmentedControl
                      value={String(props.uiPrefs.codeFontSize)}
                      options={[
                        { value: "11", label: "11 px" },
                        { value: "12", label: "12 px" },
                        { value: "13", label: "13 px" },
                        { value: "14", label: "14 px" },
                      ]}
                      onChange={(v) => props.onUpdatePrefs({ codeFontSize: Number(v) })}
                    />
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === "keyboard" && (
            <>
              <h1>Keyboard</h1>
              <p className="lead">
                Shortcuts adapt to your platform. Showing {isMac ? "macOS" : "Windows / Linux"}{" "}
                bindings.
              </p>
              <div className="set-group">
                <div className="set-list">
                  <table className="rules">
                    <tbody>
                      {[
                        ...APP_COMMANDS.filter((c) => Boolean(c.shortcut) && c.id !== "open-agent").map(
                          (c): [string, string[], string[]?] => [
                            resolveCommandTitle(c, readCommandContext()),
                            c.shortcut!,
                          ],
                        ),
                        ...LOCAL_SHORTCUTS,
                      ].map(([label, first, second]) => (
                        <tr key={label}>
                          <td>{label}</td>
                          <td className="align-end">
                            <Kbd keys={first} box />
                            {second && (
                              <>
                                {" "}
                                <Kbd keys={second} box />
                              </>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {tab === "git" && (
            <>
              <h1>Git &amp; review</h1>
              <p className="lead">Everything here runs locally and offline.</p>
              <div className="set-group">
                <div className="set-list">
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Push after commit</div>
                      <div className="d">Default for the commit button.</div>
                    </div>
                    <Toggle
                      checked={props.uiPrefs.pushAfter}
                      onChange={(pushAfter) => props.onUpdatePrefs({ pushAfter })}
                      label="Push after commit"
                    />
                  </div>
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Mark file viewed collapses it</div>
                    </div>
                    <Toggle
                      checked={props.uiPrefs.collapseViewed}
                      onChange={(collapseViewed) => props.onUpdatePrefs({ collapseViewed })}
                      label="Mark file viewed collapses it"
                    />
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === "general" && (
            <>
              <h1>General</h1>
              <p className="lead">Basics.</p>
              <div className="set-group">
                <div className="set-list">
                  <div className="set-row">
                    <div className="grow">
                      <div className="t">Open files in</div>
                    </div>
                    <SegmentedControl<EditorTarget>
                      value={props.uiPrefs.defaultEditor}
                      options={[
                        { value: "goland", label: "GoLand" },
                        { value: "vscode", label: "VS Code" },
                        { value: "zed", label: "Zed" },
                        { value: "cursor", label: "Cursor" },
                      ]}
                      onChange={(defaultEditor) => props.onUpdatePrefs({ defaultEditor })}
                    />
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    ),
  };

  return [navCol, mainCol];
}
