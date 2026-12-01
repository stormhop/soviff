import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleAlert,
  Cloud,
  Cpu,
  Eye,
  EyeOff,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { api, isKeylessProvider } from "../../../shared/api/client";
import { ProviderModelField } from "../../../features/provider-picker/ui/ProviderModelField";
import { WorkspaceDialog } from "../../../shared/ui/WorkspaceDialog";
import { clearModelCatalog } from "../../../entities/provider/model/model-cache";
import type { Provider } from "../../../entities/provider/model/types";
import "./ProviderManager.css";

export type { Provider };

type Preset = {
  key: string;
  name: string;
  category: "CLI" | "API";
  kind: string;
  icon: "terminal" | "cloud" | "server";
  description: string;
  provider: Omit<Provider, "id" | "ready">;
};

type CheckResult = {
  ok: boolean;
  signInRequired?: boolean;
  detail: string;
  models: string[];
  executable?: string;
  version?: string;
};

const presets: Preset[] = [
  {
    key: "codex",
    name: "Codex CLI",
    category: "CLI",
    kind: "codex",
    icon: "terminal",
    description: "Use your installed Codex command line login",
    provider: {
      name: "Codex CLI",
      kind: "codex",
      binary: "codex",
      model: "",
      baseURL: "",
      keyEnv: "",
    },
  },
  {
    key: "claude",
    name: "Claude Code",
    category: "CLI",
    kind: "claude",
    icon: "terminal",
    description: "Use your installed Claude Code login",
    provider: {
      name: "Claude Code",
      kind: "claude",
      binary: "claude",
      model: "",
      baseURL: "",
      keyEnv: "",
    },
  },
  {
    key: "openai",
    name: "OpenAI",
    category: "API",
    kind: "openai",
    icon: "cloud",
    description: "OpenAI Responses API with tool calling",
    provider: {
      name: "OpenAI API",
      kind: "openai",
      binary: "",
      model: "",
      baseURL: "https://api.openai.com/v1",
      keyEnv: "OPENAI_API_KEY",
    },
  },
  {
    key: "anthropic",
    name: "Anthropic",
    category: "API",
    kind: "anthropic",
    icon: "cloud",
    description: "Anthropic Messages API with tool calling",
    provider: {
      name: "Anthropic API",
      kind: "anthropic",
      binary: "",
      model: "",
      baseURL: "https://api.anthropic.com/v1",
      keyEnv: "ANTHROPIC_API_KEY",
    },
  },
  {
    key: "openai-compatible",
    name: "OpenAI compatible",
    category: "API",
    kind: "openai-compatible",
    icon: "server",
    description: "Connect to another compatible API endpoint",
    provider: {
      name: "Custom API",
      kind: "openai-compatible",
      binary: "",
      model: "",
      baseURL: "",
      keyEnv: "",
    },
  },
  {
    key: "openrouter",
    name: "OpenRouter",
    category: "API",
    kind: "openai-compatible",
    icon: "cloud",
    description: "Choose from OpenRouter’s catalog of models",
    provider: {
      name: "OpenRouter",
      kind: "openai-compatible",
      binary: "",
      model: "",
      baseURL: "https://openrouter.ai/api/v1",
      keyEnv: "OPENROUTER_API_KEY",
    },
  },
  {
    key: "ollama",
    name: "Ollama",
    category: "API",
    kind: "openai-compatible",
    icon: "server",
    description: "Use models served on this machine",
    provider: {
      name: "Ollama",
      kind: "openai-compatible",
      binary: "",
      model: "",
      baseURL: "http://127.0.0.1:11434/v1",
      keyEnv: "",
    },
  },
];

const protectedIDs = new Set(["codex", "claude", "openai", "anthropic"]);
const cliKind = (kind: string) => kind === "codex" || kind === "claude";
const clone = (provider: Provider): Provider => ({ ...provider });
const shellToken = (value: string) =>
  !/^[A-Za-z0-9_./+-]+$/.test(value)
    ? `'${value.replace(/'/g, `'\\''`)}'`
    : value;
const providerIcon = (icon: Preset["icon"], size = 16) => {
  if (icon === "terminal") return <Terminal size={size} />;
  if (icon === "server") return <Server size={size} />;
  return <Cloud size={size} />;
};
const describe = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function ProviderManager({
  providers,
  initialID,
  onSaved,
  onClose,
  onUse,
}: {
  providers: Provider[];
  initialID: string;
  onSaved: (id: string) => Promise<Provider[]>;
  onClose: () => void;
  onUse: (id: string) => void;
}) {
  const [catalog, setCatalog] = useState(providers.map(clone));
  const [selectedID, setSelectedID] = useState(initialID);
  const [draft, setDraft] = useState<Provider | null>(
    providers.find((provider) => provider.id === initialID)
      ? clone(providers.find((provider) => provider.id === initialID)!)
      : null,
  );
  const [secret, setSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [mode, setMode] = useState<"profile" | "add">("profile");
  const [expanded, setExpanded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<CheckResult | null>(null);
  const [providerProbe, setProviderProbe] = useState<CheckResult | null>(null);
  const [destinationNeedsKey, setDestinationNeedsKey] = useState(false);
  const [loginCopied, setLoginCopied] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [signInMessage, setSignInMessage] = useState("");
  const [testError, setTestError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [leaveTarget, setLeaveTarget] = useState("");
  const checkID = useRef(0);
  const saveID = useRef(0);
  const signInID = useRef(0);
  const previousInitialID = useRef(initialID);
  const isCLI = !!draft && cliKind(draft.kind);
  const isProtected = !!draft && protectedIDs.has(draft.id);
  const currentProvider = catalog.find(
    (provider) => provider.id === selectedID,
  );
  const connectionEdited =
    !!draft &&
    (!currentProvider ||
      draft.binary !== currentProvider.binary ||
      draft.baseURL !== currentProvider.baseURL ||
      draft.keyEnv !== currentProvider.keyEnv ||
      !!secret);
  let connectionStatus = "Not checked";
  if (testError)
    connectionStatus = providerProbe?.signInRequired
      ? "Sign-in required"
      : "Check failed";
  else if (testResult) connectionStatus = isCLI ? "Signed in" : "Connected";
  else if (!connectionEdited && currentProvider?.ready)
    connectionStatus = isCLI ? "CLI installed" : "Configured";
  const connectionGood =
    !testError &&
    (!!testResult || (!connectionEdited && !!currentProvider?.ready));
  const loginCommand =
    draft && isCLI
      ? `${shellToken(providerProbe?.executable || draft.binary.trim() || (draft.kind === "codex" ? "codex" : "claude"))} ${draft.kind === "codex" ? "login" : "auth login"}`
      : "";
  const nativeShell =
    document.documentElement.classList.contains("native-shell");

  useEffect(() => {
    setCatalog(providers.map(clone));
    const active = providers.find((provider) => provider.id === selectedID);
    if (active && !dirty && !adding) setDraft(clone(active));
  }, [providers]);

  useEffect(() => {
    if (initialID === previousInitialID.current) return;
    previousInitialID.current = initialID;
    const provider = providers.find((item) => item.id === initialID);
    if (!provider) return;
    if (dirty) {
      setLeaveTarget(initialID);
      return;
    }
    applyProfile(provider);
  }, [initialID]);

  function invalidateTest() {
    checkID.current++;
    signInID.current++;
    setTesting(false);
    setSigningIn(false);
    setTestResult(null);
    setProviderProbe(null);
    setTestError("");
    setSignInMessage("");
  }

  function update(field: keyof Provider, value: string) {
    if (!draft) return;
    if (field !== "model" && field !== "name") invalidateTest();
    if (field === "baseURL") {
      let changedOrigin = true;
      try {
        changedOrigin =
          new URL(String(value)).origin !== new URL(draft.baseURL).origin;
      } catch {}
      if (changedOrigin) {
        setSecret("");
        setDestinationNeedsKey(true);
        setDraft({ ...draft, baseURL: value, keyEnv: "", ready: false });
        setDirty(true);
        setSaved(false);
        setSaveError("");
        return;
      }
    }
    setDraft({
      ...draft,
      [field]: value,
      ready: field === "binary" ? false : draft.ready,
    });
    setDirty(true);
    setSaved(false);
    setSaveError("");
  }

  function selectProfile(id: string) {
    const provider = catalog.find((item) => item.id === id);
    if (!provider) return;
    if (dirty) {
      setLeaveTarget(id);
      return;
    }
    applyProfile(provider);
  }

  function applyProfile(provider: Provider) {
    invalidateTest();
    setSelectedID(provider.id);
    setDraft(clone(provider));
    setSecret("");
    setShowSecret(false);
    setDestinationNeedsKey(false);
    setSignInMessage("");
    setSaveError("");
    setSaved(false);
    setExpanded(false);
    setAdding(false);
    setDirty(false);
    setMode("profile");
  }

  function continueSwitch(discard: boolean) {
    const target = catalog.find((provider) => provider.id === leaveTarget);
    if (!discard || !target) {
      setLeaveTarget("");
      return;
    }
    setDirty(false);
    setLeaveTarget("");
    applyProfile(target);
  }

  function addPreset(preset: Preset) {
    invalidateTest();
    const id = crypto.randomUUID();
    setSelectedID(id);
    setDraft({ ...preset.provider, id, ready: false });
    setSecret("");
    setShowSecret(false);
    setDestinationNeedsKey(false);
    setSignInMessage("");
    setDirty(true);
    setSaved(false);
    setTestResult(null);
    setTestError("");
    setSaveError("");
    setExpanded(false);
    setMode("profile");
    setAdding(true);
  }

  function resetDraft() {
    if (adding) {
      setDraft(null);
      setSelectedID("");
      setAdding(false);
      setDirty(false);
      setSecret("");
      setMode("add");
      return;
    }
    const original = catalog.find((provider) => provider.id === selectedID);
    if (!original) return;
    setDraft(clone(original));
    setDirty(false);
    setSecret("");
    setDestinationNeedsKey(false);
    setSaved(false);
    setSaveError("");
    invalidateTest();
  }

  async function testConnection() {
    if (!draft) return;
    const id = ++checkID.current;
    const provider = clone(draft);
    setTesting(true);
    setTestResult(null);
    setProviderProbe(null);
    setTestError("");
    setSaveError("");
    try {
      const result = await api<CheckResult>("agent/check-provider", {
        agent: {
          providers: [provider],
          keys: secret ? { [provider.id]: secret } : {},
        },
      });
      if (id !== checkID.current || selectedID !== provider.id) return;
      setProviderProbe(result);
      if (!result.ok) {
        setTestError(result.detail || "Connection check failed.");
        return;
      }
      const resultSnapshot = {
        ok: result.ok,
        detail: result.detail,
        models: Array.isArray(result.models) ? result.models : [],
        executable: result.executable,
        version: result.version,
      };
      setTestResult(resultSnapshot);
    } catch (error) {
      if (id === checkID.current && selectedID === provider.id)
        setTestError(describe(error));
    } finally {
      if (id === checkID.current && selectedID === provider.id)
        setTesting(false);
    }
  }

  async function saveProfile() {
    if (!draft || saving || !draft.name.trim()) return;
    const id = ++saveID.current;
    const target = clone(draft);
    setSaving(true);
    setSaveError("");
    setSaved(false);
    try {
      const next = catalog.some((item) => item.id === target.id)
        ? catalog.map((item) => (item.id === target.id ? target : item))
        : [...catalog, target];
      await api("agent/configure", {
        agent: {
          providers: next,
          keys: secret ? { [target.id]: secret } : {},
        },
      });
      if (id !== saveID.current) return;
      if (secret) clearModelCatalog(target.id);
      const refreshed = await onSaved(target.id);
      const savedProvider =
        refreshed.find((item) => item.id === target.id) || target;
      setCatalog(refreshed.map(clone));
      setDraft(clone(savedProvider));
      setSecret("");
      setDestinationNeedsKey(false);
      setDirty(false);
      setAdding(false);
      setSaved(true);
    } catch (error) {
      if (id === saveID.current) setSaveError(describe(error));
    } finally {
      if (id === saveID.current) setSaving(false);
    }
  }

  async function removeProfile() {
    if (!draft || isProtected || removeBusy) return;
    setRemoveBusy(true);
    setSaveError("");
    try {
      const next = catalog.filter((provider) => provider.id !== draft.id);
      await api("agent/configure", { agent: { providers: next, keys: {} } });
      const refreshed = await onSaved(next[0]?.id || "");
      setCatalog(refreshed.map(clone));
      setRemoveOpen(false);
      setDraft(refreshed[0] ? clone(refreshed[0]) : null);
      setSelectedID(refreshed[0]?.id || "");
      setDirty(false);
      setSecret("");
      setDestinationNeedsKey(false);
      invalidateTest();
      setSaved(false);
      setMode(refreshed.length ? "profile" : "add");
    } catch (error) {
      setSaveError(describe(error));
    } finally {
      setRemoveBusy(false);
    }
  }

  async function copyLoginCommand() {
    if (!loginCommand) return;
    try {
      if (nativeShell) await api("copy", { text: loginCommand });
      else await navigator.clipboard.writeText(loginCommand);
      setLoginCopied(true);
      window.setTimeout(() => setLoginCopied(false), 1500);
    } catch (error) {
      setTestError(describe(error));
    }
  }

  async function openSignIn() {
    if (!draft || !isCLI || signingIn) return;
    const id = ++signInID.current;
    const provider = clone(draft);
    setSigningIn(true);
    setSignInMessage("");
    try {
      const result = await api<{ detail: string }>("agent/sign-in", {
        agent: { providers: [provider] },
      });
      if (id !== signInID.current || selectedID !== provider.id) return;
      setSignInMessage(
        `${result.detail || "Sign-in command opened."} Complete sign-in, then click Test connection.`,
      );
    } catch (error) {
      if (id === signInID.current && selectedID === provider.id)
        setTestError(describe(error));
    } finally {
      if (id === signInID.current && selectedID === provider.id)
        setSigningIn(false);
    }
  }

  function headerBack() {
    if (dirty) {
      setLeaveTarget("__close__");
      return;
    }
    onClose();
  }

  return (
    <div
      className="provider-page"
      inert={saving || removeBusy}
      aria-busy={saving || removeBusy}
    >
      <header className="provider-page-header">
        <div className="provider-page-heading">
          <div>
            <h1>Providers</h1>
          </div>
        </div>
        <div className="provider-header-actions">
          {catalog.length > 0 && (
            <button
              className="button provider-add-top"
              onClick={() => {
                if (dirty) setLeaveTarget("__add__");
                else setMode("add");
              }}
            >
              <Plus size={14} />
              Add connection
            </button>
          )}
          {mode === "profile" && draft && (dirty || adding) && (
            <button
              className="button primary provider-save-button"
              disabled={saving || !draft.name.trim()}
              onClick={() => void saveProfile()}
            >
              {saving ? <LoaderCircle size={14} className="rotating" /> : <Check size={14} />}
              {saving ? "Saving…" : adding ? "Save connection" : "Save changes"}
            </button>
          )}
          <button className="provider-back" onClick={headerBack}>
            Done
          </button>
        </div>
      </header>
      <div className="provider-workspace">
        <aside className="provider-sidebar">
          <div className="provider-sidebar-heading">
            <span>CONNECTIONS</span>
            <span>{catalog.length}</span>
          </div>
          {catalog.some(
            (item) => item.kind === "codex" || item.kind === "claude",
          ) && (
            <section
              className="provider-group"
              aria-label="Command line connections"
            >
              <h2>COMMAND LINE</h2>
              {catalog
                .filter((item) => cliKind(item.kind))
                .map((item) => (
                  <button
                    key={item.id}
                    className={`provider-entry ${selectedID === item.id ? "selected" : ""}`}
                    aria-current={selectedID === item.id ? "true" : undefined}
                    onClick={() => selectProfile(item.id)}
                  >
                    <span className="provider-entry-icon">
                      <Terminal size={15} />
                    </span>
                    <span className="provider-entry-copy">
                      <strong>{item.name}</strong>
                      <small>{item.model || (cliKind(item.kind) ? "CLI default model" : "Choose model")}</small>
                    </span>
                    <span
                      className={`provider-dot ${item.ready ? "ready" : ""}`}
                    />
                  </button>
                ))}
            </section>
          )}
          {catalog.some((item) => !cliKind(item.kind)) && (
            <section className="provider-group" aria-label="API connections">
              <h2>API CONNECTIONS</h2>
              {catalog
                .filter((item) => !cliKind(item.kind))
                .map((item) => (
                  <button
                    key={item.id}
                    className={`provider-entry ${selectedID === item.id ? "selected" : ""}`}
                    aria-current={selectedID === item.id ? "true" : undefined}
                    onClick={() => selectProfile(item.id)}
                  >
                    <span className="provider-entry-icon">
                      {providerIcon(
                        item.baseURL.startsWith("http://127.0.0.1")
                          ? "server"
                          : "cloud",
                        15,
                      )}
                    </span>
                    <span className="provider-entry-copy">
                      <strong>{item.name}</strong>
                      <small>
                        {item.model ||
                          item.baseURL.replace(/^https?:\/\//, "") ||
                          "Choose model"}
                      </small>
                    </span>
                    <span
                      className={`provider-dot ${item.ready ? "ready" : ""}`}
                    />
                  </button>
                ))}
            </section>
          )}
          <div className="provider-sidebar-foot">
            <ShieldCheck size={14} />
            <span>
              API keys stay in memory for this app run.
            </span>
          </div>
        </aside>
        <main className="provider-detail">
          {mode === "add" ? (
            <div className="provider-add-view">
              <div className="provider-section-heading">
                <h2>Choose a provider</h2>
                <p>Choose a command line tool, API, or local model server.</p>
              </div>
              <div className="provider-presets">
                {presets.map((preset) => {
                  return (
                    <button
                      key={preset.key}
                      className="provider-preset"
                      disabled={adding}
                      onClick={() => addPreset(preset)}
                    >
                      <span className="provider-preset-icon">
                        {providerIcon(preset.icon, 16)}
                      </span>
                      <span>
                        <strong>{preset.name}</strong>
                        <small>{preset.description}</small>
                      </span>
                      <ArrowRight size={15} />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : draft ? (
            <div className="provider-editor">
              <div className="provider-detail-heading">
                <div className="provider-identity">
                  <span>
                    <h2>{draft.name || "New connection"}</h2>
                  </span>
                </div>
              </div>
              <div className="provider-form">
                <div className="provider-form-main">
                  <label>
                    <span>Provider name</span>
                    <input
                      aria-label="Provider name"
                      value={draft.name}
                      onChange={(e) => update("name", e.target.value)}
                    />
                  </label>
                  {isCLI ? (
                    <>
                      <div className="provider-inline-fields">
                        <label className="provider-field-wide">
                          <span>CLI executable</span>
                          <input
                            aria-label="CLI executable"
                            value={draft.binary}
                            onChange={(e) => update("binary", e.target.value)}
                            spellCheck={false}
                          />
                          <small>
                            Leave the default command or enter its absolute
                            path. Installation is checked without starting a
                            task.
                          </small>
                        </label>
                        <ProviderModelField
                          provider={draft}
                          secret={secret}
                          onModel={(model) => update("model", model)}
                        />
                      </div>
                      <div className="provider-login-row">
                        <span className="provider-login-command">
                          <Terminal size={13} />
                          <code>{loginCommand}</code>
                        </span>
                        <button
                          className="button provider-copy-command"
                          onClick={() => void copyLoginCommand()}
                        >
                          <KeyRound size={13} />
                          {loginCopied ? "Copied" : "Copy command"}
                        </button>
                        {nativeShell && (
                          <button
                            className="button provider-sign-in"
                            disabled={signingIn}
                            onClick={() => void openSignIn()}
                          >
                            {signingIn ? (
                              <LoaderCircle size={13} className="rotating" />
                            ) : (
                              <ExternalLink size={13} />
                            )}
                            Sign in with Terminal
                          </button>
                        )}
                      </div>
                      {signInMessage && (
                        <p className="provider-sign-in-result" role="status">
                          {signInMessage}
                        </p>
                      )}
                      {providerProbe?.executable && (
                        <p className="provider-detected-path">
                          <span>Detected</span>
                          <code>{providerProbe.executable}</code>
                          {providerProbe.version && (
                            <small>{providerProbe.version}</small>
                          )}
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <label>
                        <span>API base URL</span>
                        <input
                          aria-label="API base URL"
                          value={draft.baseURL}
                          onChange={(e) => {
                            setDestinationNeedsKey(false);
                            update("baseURL", e.target.value);
                          }}
                          spellCheck={false}
                        />
                        <small>
                          Use the API root ending in /v1. The app adds the
                          provider endpoint.
                        </small>
                        {destinationNeedsKey && !isKeylessProvider(draft) && (
                          <small className="provider-credential-reset">
                            Endpoint changed. Enter credentials for this
                            service, then test the connection.
                          </small>
                        )}
                      </label>
                      <div className="provider-inline-fields">
                        <ProviderModelField
                          provider={draft}
                          secret={secret}
                          onModel={(model) => update("model", model)}
                        />
                        <label>
                          <span>API key</span>
                          <div className="provider-secret-field">
                            <input
                              aria-label="API key"
                              type={showSecret ? "text" : "password"}
                              autoComplete="new-password"
                              value={secret}
                              placeholder={
                                !destinationNeedsKey &&
                                currentProvider?.hasKey &&
                                currentProvider?.baseURL === draft.baseURL &&
                                currentProvider?.keyEnv === draft.keyEnv
                                  ? "Configured · leave empty to keep"
                                  : "Enter an API key"
                              }
                              onChange={(e) => {
                                setSecret(e.target.value);
                                invalidateTest();
                                setDirty(true);
                                setSaved(false);
                              }}
                            />
                            <button
                              type="button"
                              aria-label={
                                showSecret ? "Hide API key" : "Show API key"
                              }
                              onClick={() => setShowSecret((value) => !value)}
                            >
                              {showSecret ? (
                                <EyeOff size={14} />
                              ) : (
                                <Eye size={14} />
                              )}
                            </button>
                          </div>
                          <small>
                            Leave empty to keep the current key.
                          </small>
                        </label>
                      </div>
                      <button
                        className="provider-advanced-toggle"
                        aria-expanded={expanded}
                        onClick={() => setExpanded((value) => !value)}
                      >
                        <ChevronDown size={14} />
                        Advanced settings
                      </button>
                      {expanded && (
                        <div className="provider-advanced">
                          <label>
                            <span>Key environment variable</span>
                            <input
                              aria-label="Key environment variable"
                              value={draft.keyEnv}
                              placeholder="Optional, for example OPENAI_API_KEY"
                              onChange={(e) => update("keyEnv", e.target.value)}
                              spellCheck={false}
                            />
                            <small>
                              Read from the app process. Save this profile
                              before testing with the variable.
                            </small>
                          </label>
                          <p>
                            <KeyRound size={14} />
                            Use an environment variable if the application is
                            launched from a shell.
                          </p>
                        </div>
                      )}
                    </>
                  )}
                </div>
                <aside className="provider-check-panel">
                  <div className="provider-check-heading">
                    <span>CONNECTION</span>
                    <span className={connectionGood ? "ready" : ""}>
                      <i />
                      {connectionStatus}
                    </span>
                  </div>
                  <button
                    className="button provider-test-button"
                    disabled={
                      testing ||
                      saving ||
                      (isCLI ? !draft.binary.trim() : !draft.baseURL.trim())
                    }
                    onClick={() => void testConnection()}
                  >
                    {testing ? (
                      <LoaderCircle size={14} className="rotating" />
                    ) : (
                      <RefreshCw size={14} />
                    )}
                    Test connection
                  </button>
                  {!isCLI &&
                    !secret &&
                    !currentProvider?.ready &&
                    !draft.keyEnv &&
                    !isKeylessProvider(draft) && (
                      <p className="provider-test-hint">
                        Add a key or choose an environment variable first.
                      </p>
                    )}
                  {testResult && (
                    <div className="provider-check-result" role="status">
                      <Check size={14} />
                      <span>
                        {testResult.detail ||
                          "API access confirmed. The model catalog is reachable. Tool support is checked by the model when a task runs."}
                      </span>
                      {testResult.models.length > 0 && (
                        <small>
                          Choose a model from the discovered list or enter one
                          manually.
                        </small>
                      )}
                    </div>
                  )}
                  {testError && (
                    <div className="provider-check-error" role="alert">
                      <CircleAlert size={14} />
                      <span>{testError}</span>
                    </div>
                  )}
                  {!testResult && !testError && (
                    <p className="provider-check-hint">
                      {isCLI
                        ? "Checks the command and sign-in status. This does not start a task."
                        : "Checks API access and may list models. Tool support depends on the selected model."}
                    </p>
                  )}
                  {dirty && !adding && (
                    <button
                      className="provider-reset"
                      disabled={saving || testing}
                      onClick={resetDraft}
                    >
                      Discard unsaved changes
                    </button>
                  )}
                  {saved && !dirty && (
                    <p className="provider-save-success" role="status">
                      <Check size={13} />
                      Saved
                    </p>
                  )}
                  {currentProvider?.ready &&
                    !dirty &&
                    !testError &&
                    !testing && (
                      <button
                        className="button primary provider-use-button"
                        onClick={() => onUse(currentProvider?.id || selectedID)}
                      >
                        Use in agent
                        <ArrowRight size={14} />
                      </button>
                    )}
                  {saveError && (
                    <div className="provider-check-error" role="alert">
                      <CircleAlert size={14} />
                      <span>{saveError}</span>
                    </div>
                  )}
                </aside>
              </div>
              <footer className="provider-editor-footer">
                {isProtected ? (
                  <span>
                    <ShieldCheck size={14} />
                    Built-in connection
                  </span>
                ) : (
                  !adding && (
                    <button
                      className="provider-remove"
                      disabled={saving || removeBusy}
                      onClick={() => setRemoveOpen(true)}
                    >
                      <Trash2 size={14} />
                      Remove connection
                    </button>
                  )
                )}
              </footer>
            </div>
          ) : (
            <div className="provider-empty-state">
              <span className="provider-large-icon">
                <Cpu size={20} />
              </span>
              <h2>No provider configured</h2>
              <p>
                Add a command line provider, a hosted API, or a local model
                server to start a task.
              </p>
              <button className="button primary" onClick={() => setMode("add")}>
                <Plus size={14} />
                Add connection
              </button>
            </div>
          )}
        </main>
      </div>
      {leaveTarget && (
        <WorkspaceDialog className="provider-confirm" role="alertdialog" label="Discard unsaved changes?" onDismiss={() => setLeaveTarget("")}>
            <h2>Discard unsaved changes?</h2>
            <p>Your current edits and any new API key will be cleared.</p>
            <div>
              <button className="button" onClick={() => setLeaveTarget("")}>
                Keep editing
              </button>
              <button
                className="button primary"
                onClick={() => {
                  const target = leaveTarget;
                  if (target === "__add__") {
                    setLeaveTarget("");
                    setDirty(false);
                    setAdding(false);
                    setSecret("");
                    setMode("add");
                  } else if (target === "__close__") {
                    setLeaveTarget("");
                    setDirty(false);
                    onClose();
                  } else continueSwitch(true);
                }}
              >
                Discard changes
              </button>
            </div>
        </WorkspaceDialog>
      )}
      {removeOpen && draft && (
        <WorkspaceDialog className="provider-confirm" role="alertdialog" label={`Remove ${draft.name}?`} onDismiss={() => { if (!removeBusy) setRemoveOpen(false); }}>
            <h2>Remove {draft.name}?</h2>
            <p>
              Past sessions that use this connection will be unable to continue
              until the profile is restored. The provider settings and unsaved
              API key will be removed.
            </p>
            <div>
              <button
                className="button"
                disabled={removeBusy}
                onClick={() => setRemoveOpen(false)}
              >
                Keep connection
              </button>
              <button
                className="button danger"
                disabled={removeBusy}
                onClick={() => void removeProfile()}
              >
                {removeBusy ? "Removing…" : "Remove connection"}
              </button>
            </div>
        </WorkspaceDialog>
      )}
    </div>
  );
}
