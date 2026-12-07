import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useAccountLogin } from "../../../entities/provider/model/use-account-login";
import { api } from "../../../shared/api/client";
import { invalidateProviderModels } from "../../../shared/api/query-client";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import { Input } from "../../../shared/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../shared/ui/select";
import { AntigravitySignInInline } from "../../../widgets/provider-accounts/AntigravitySignInFlow";
import { SettingsGroup } from "./SettingsGroup";
import { SettingRow } from "./SettingRow";

type Account = {
  id: string;
  name: string;
  provider: string;
  email?: string;
  subject?: string;
};
type Catalog = {
  accounts: Account[] | null;
  active: Record<string, string>;
  systemDefault?: Record<string, string>;
};
type Method =
  "oauth-personal" | "oauth-business" | "gemini-api-key" | "agent-platform";
type AuthState = {
  config: { method: Method; gcpProject?: string; gcpLocation?: string };
  apiKey: { saved: boolean; source: "keychain" | "environment" | "none" };
  detection: {
    googleAccount: boolean;
    geminiApiKey: boolean;
    adc: boolean;
    project?: string;
    location?: string;
  };
  terminalPolicy: {
    antigravityAccountSwitchRunningSessions: "ask" | "restart" | "keep";
  };
};
type AccountHealth = {
  ok: boolean;
  signInRequired?: boolean;
  detail?: string;
  identity?: { email?: string };
};

const methods: { value: Method; name: string; description: string }[] = [
  {
    value: "oauth-personal",
    name: "Google account",
    description: "Your personal Google AI plan",
  },
  {
    value: "oauth-business",
    name: "Gemini Enterprise",
    description: "Your organization's license",
  },
  {
    value: "gemini-api-key",
    name: "Gemini API key",
    description: "A key from Google AI Studio",
  },
  {
    value: "agent-platform",
    name: "Google Agent Platform",
    description: "Your gcloud login (ADC)",
  },
];

export function AntigravityAccounts({
  catalog,
  agentId,
  ready,
  loading,
  onCatalogReload,
}: {
  catalog?: Catalog;
  agentId: string;
  ready: boolean;
  loading: boolean;
  onCatalogReload: () => void;
}) {
  const client = useQueryClient();
  const updateSettings = useSettingsStore((state) => state.updateSettings);
  const runningPolicy = useSettingsStore(
    (state) => state.settings.antigravityAccountSwitchRunningSessions,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [methodDraft, setMethodDraft] = useState<Method>("oauth-personal");
  const [projectDraft, setProjectDraft] = useState("");
  const [locationDraft, setLocationDraft] = useState("");
  const auth = useQuery({
    queryKey: ["antigravity-chat-auth"],
    queryFn: ({ signal }) =>
      api<AuthState>(
        "accounts/manage",
        { provider: "antigravity", action: "chat-auth-read" },
        signal,
      ),
    retry: false,
  });
  const state = auth.data;
  const selectedMethod = state ? methodDraft : "oauth-personal";
  const googleMethod =
    selectedMethod === "oauth-personal" || selectedMethod === "oauth-business";
  const methodReady =
    state?.config.method === selectedMethod &&
    (selectedMethod !== "oauth-business" ||
      Boolean(state.config.gcpProject && state.config.gcpLocation));
  const accounts =
    catalog?.accounts?.filter(
      (account) => account.provider === "antigravity",
    ) ?? [];
  const active = catalog?.active.antigravity ?? "";
  const systemDefault = catalog?.systemDefault?.antigravity ?? "";
  const login = useAccountLogin("antigravity", agentId);
  const system = useQuery({
    queryKey: ["account-health", "antigravity", ""],
    queryFn: ({ signal }) =>
      api<AccountHealth>(
        "accounts/manage",
        { provider: "antigravity", action: "check", id: "" },
        signal,
      ),
    enabled: ready && googleMethod,
    staleTime: 30_000,
    retry: false,
  });
  const systemDefaultProfile = accounts.find(
    (account) => account.id === systemDefault,
  );
  const systemDefaultMatchesCurrent =
    system.data?.ok === true &&
    (!system.data.identity?.email ||
      !systemDefaultProfile?.email ||
      system.data.identity.email.toLowerCase() ===
        systemDefaultProfile.email.toLowerCase());
  const selectedAccount =
    active || (systemDefaultMatchesCurrent ? systemDefault : "");

  useEffect(() => {
    if (!auth.data) return;
    setMethodDraft(auth.data.config.method);
    setProjectDraft(auth.data.config.gcpProject ?? "");
    setLocationDraft(auth.data.config.gcpLocation ?? "");
  }, [
    auth.data?.config.method,
    auth.data?.config.gcpProject,
    auth.data?.config.gcpLocation,
  ]);

  async function saveAuth(config: AuthState["config"]) {
    setError("");
    setBusy(true);
    try {
      const next = await api<AuthState>("accounts/manage", {
        provider: "antigravity",
        action: "chat-auth-save",
        config,
      });
      client.setQueryData(["antigravity-chat-auth"], next);
      invalidateProviderModels(agentId);
      setMethodDraft(next.config.method);
      setProjectDraft(next.config.gcpProject ?? "");
      setLocationDraft(next.config.gcpLocation ?? "");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setError("");
    setBusy(true);
    try {
      const detected = await api<{ detection: AuthState["detection"] }>(
        "accounts/manage",
        { provider: "antigravity", action: "chat-auth-detect" },
      );
      client.setQueryData<AuthState>(
        ["antigravity-chat-auth"],
        (current) => current && { ...current, detection: detected.detection },
      );
      await Promise.all([auth.refetch(), system.refetch()]);
      onCatalogReload();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function change(action: string, id: string, name?: string) {
    setError("");
    setBusy(true);
    try {
      const next = await api<Catalog>("accounts/manage", {
        provider: "antigravity",
        action,
        id,
        name,
      });
      client.setQueryData(["provider-accounts"], next);
      onCatalogReload();
      if (action === "select" || action === "remove")
        invalidateProviderModels("antigravity");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveCurrent() {
    setError("");
    setBusy(true);
    try {
      const next = await api<Catalog>("accounts/manage", {
        provider: "antigravity",
        action: "save-current-account",
      });
      client.setQueryData(["provider-accounts"], next);
      onCatalogReload();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function readSystemIdentity() {
    setError("");
    try {
      const identity = await api<AccountHealth>("accounts/manage", {
        provider: "antigravity",
        action: "read-system-identity",
        id: "",
      });
      client.setQueryData(["account-health", "antigravity", ""], identity);
      if (!identity.identity?.email)
        setError(msg("Email is unavailable for this sign-in."));
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  async function saveKey() {
    setError("");
    setBusy(true);
    try {
      const next = await api<AuthState>("accounts/manage", {
        provider: "antigravity",
        action: "chat-api-key-save",
        text: keyDraft,
      });
      client.setQueryData(["antigravity-chat-auth"], next);
      setKeyDraft("");
      invalidateProviderModels(agentId);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function clearKey() {
    setError("");
    setBusy(true);
    try {
      const next = await api<AuthState>("accounts/manage", {
        provider: "antigravity",
        action: "chat-api-key-clear",
      });
      client.setQueryData(["antigravity-chat-auth"], next);
      invalidateProviderModels(agentId);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsGroup
      id="antigravity"
      actionInline
      transparent
      title={
        <span className="flex items-center gap-2">
          <span aria-hidden="true">
            <AgentIcon agent="antigravity" className="size-4" />
          </span>
          Antigravity
        </span>
      }
      description={msg(
        "Chats and agy in the terminal share Google accounts. Chats can also use a Gemini API key or gcloud.",
      )}
      action={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={msg("Refresh accounts")}
          disabled={busy || auth.isFetching}
          onClick={() => void refresh()}
        >
          {auth.isFetching ? (
            <Loader2 className="animate-spin" />
          ) : (
            <RefreshCw />
          )}
        </Button>
      }
    >
      <div className="space-y-0 py-2">
        {auth.isPending && (
          <p role="status" className="py-2 text-sm text-muted-foreground">
            {msg("Loading sign-in settings…")}
          </p>
        )}
        {state && (
          <SettingRow name="Sign in with">
            <Select
              value={selectedMethod}
              disabled={busy}
              onValueChange={(value) => {
                const nextMethod = value as Method;
                if (nextMethod === "oauth-business") setMethodDraft(nextMethod);
                else void saveAuth({ ...state.config, method: nextMethod });
              }}
            >
              <SelectTrigger
                className="w-56 max-w-full"
                aria-label={msg("Sign in with")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                position="item-aligned"
                className="antigravity-auth-method-picker"
              >
                {methods.map((item) => (
                  <SelectItem
                    key={item.value}
                    value={item.value}
                    description={msg(item.description)}
                  >
                    {msg(item.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
        )}
        {state && selectedMethod === "oauth-business" && (
          <div className="space-y-2 pb-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                aria-label={msg("Google Cloud project ID")}
                placeholder={msg("Google Cloud project ID")}
                value={projectDraft}
                disabled={busy}
                onChange={(event) => setProjectDraft(event.target.value)}
              />
              <Input
                aria-label={msg("Google Cloud location")}
                placeholder={msg("Google Cloud location")}
                value={locationDraft}
                disabled={busy}
                onChange={(event) => setLocationDraft(event.target.value)}
              />
            </div>
            <div className="flex justify-end">
              <Button
                size="sm"
                disabled={busy || !projectDraft.trim() || !locationDraft.trim()}
                onClick={() =>
                  void saveAuth({
                    method: "oauth-business",
                    gcpProject: projectDraft.trim(),
                    gcpLocation: locationDraft.trim(),
                  })
                }
              >
                {msg("Save sign-in method")}
              </Button>
            </div>
          </div>
        )}
        {state && selectedMethod === "agent-platform" && (
          <div className="space-y-2 pb-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                aria-label={msg("Google Cloud project ID (optional)")}
                placeholder={msg("Google Cloud project ID (optional)")}
                value={projectDraft}
                disabled={busy}
                onChange={(event) => setProjectDraft(event.target.value)}
                onBlur={() =>
                  void saveAuth({
                    method: "agent-platform",
                    gcpProject: projectDraft,
                    gcpLocation: locationDraft,
                  })
                }
              />
              <Input
                aria-label={msg("Google Cloud location (optional)")}
                placeholder={msg("Google Cloud location (optional)")}
                value={locationDraft}
                disabled={busy}
                onChange={(event) => setLocationDraft(event.target.value)}
                onBlur={() =>
                  void saveAuth({
                    method: "agent-platform",
                    gcpProject: projectDraft,
                    gcpLocation: locationDraft,
                  })
                }
              />
            </div>
            <p role="status" className="text-xs text-muted-foreground">
              {state.detection.adc
                ? msg("Google Cloud credentials detected.")
                : msg("No Google Cloud credentials detected.")}
              {state.detection.project ? ` · ${state.detection.project}` : ""}
              {state.detection.location ? ` · ${state.detection.location}` : ""}
            </p>
          </div>
        )}
        {state && selectedMethod === "gemini-api-key" && (
          <SettingRow
            name="Gemini API key"
            detail={
              state.apiKey.saved
                ? msg("Key saved securely on this device.")
                : state.apiKey.source === "environment"
                  ? msg("Using GEMINI_API_KEY from the environment.")
                  : msg("No Gemini API key is configured.")
            }
          >
            <div className="flex flex-wrap gap-2">
              <Input
                type="password"
                autoComplete="new-password"
                aria-label={msg("Gemini API key")}
                placeholder={msg("Paste API key")}
                value={keyDraft}
                disabled={busy}
                onChange={(event) => setKeyDraft(event.target.value)}
              />
              <Button
                size="sm"
                disabled={busy || !keyDraft.trim()}
                onClick={() => void saveKey()}
              >
                {msg("Save key")}
              </Button>
              {state.apiKey.saved && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void clearKey()}
                >
                  {msg("Remove key")}
                </Button>
              )}
            </div>
          </SettingRow>
        )}
        {state && googleMethod && (
          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">{msg("Accounts")}</h3>
              {system.data?.ok && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || login.busy || !methodReady}
                  onClick={() => void login.start()}
                >
                  <Plus />
                  {msg("Add account")}
                </Button>
              )}
            </div>
            {!selectedAccount && (
              <SystemAccountRow
                health={system.data}
                active={system.data?.ok === true}
                loading={system.isFetching}
                busy={busy || login.busy || !ready || !methodReady}
                flow={login.flow?.accountId === "" ? login.flow : undefined}
                code={login.code}
                setCode={login.setCode}
                submitting={login.submitting}
                error={login.error}
                signIn={() => void login.startActive()}
                save={saveCurrent}
                readIdentity={() => void readSystemIdentity()}
                answer={() => void login.answer()}
                cancel={() => void login.cancel()}
                openLink={(url) => void login.openLink(url)}
              />
            )}
            {accounts.map((account) => (
              <SavedAccountRow
                key={account.id}
                account={account}
                active={account.id === selectedAccount}
                ready={ready}
                busy={busy || login.busy}
                activate={() => void change("select", account.id)}
                signIn={() => void login.start(account.id)}
                remove={async () => {
                  if (
                    await confirmAction({
                      title: msg("Remove {{v0}} from Hunklo?", {
                        v0: account.name,
                      }),
                      confirmLabel: msg("Remove"),
                      destructive: true,
                    })
                  )
                    await change("remove", account.id);
                }}
                flow={
                  login.flow?.accountId === account.id ? login.flow : undefined
                }
                code={login.code}
                setCode={login.setCode}
                submitting={login.submitting}
                error={login.error}
                answer={() => void login.answer()}
                cancel={() => void login.cancel()}
                openLink={(url) => void login.openLink(url)}
              />
            ))}
            {login.flow?.phase === "waiting" &&
              login.flow.accountId !== "" &&
              !accounts.some(
                (account) => account.id === login.flow?.accountId,
              ) && (
                <AntigravitySignInInline
                  flow={login.flow}
                  code={login.code}
                  setCode={login.setCode}
                  busy={login.submitting}
                  error={login.error}
                  onSubmit={() => void login.answer()}
                  onCancel={() => void login.cancel()}
                  onOpenLink={(url) => void login.openLink(url)}
                />
              )}
          </div>
        )}
        {!ready && !loading && (
          <p className="py-2 text-xs text-muted-foreground">
            {msg(
              "Antigravity CLI is unavailable. Set up agy to use Google account sign-in.",
            )}
          </p>
        )}
        {state && (
          <div className="mt-2 border-t border-border pt-2">
            <SettingRow
              name="When you switch accounts while agy is running in terminals"
              detail={msg(
                "Inactive resumable sessions switch automatically. Busy sessions and sessions without a saved chat keep running with a restart button.",
              )}
            >
              <Select
                value={
                  runningPolicy ??
                  state.terminalPolicy.antigravityAccountSwitchRunningSessions
                }
                onValueChange={(value) => {
                  if (
                    value === "ask" ||
                    value === "restart" ||
                    value === "keep"
                  )
                    void updateSettings({
                      antigravityAccountSwitchRunningSessions: value,
                    });
                }}
              >
                <SelectTrigger
                  className="h-auto! max-w-full py-0.5 *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:whitespace-normal"
                  aria-label={msg(
                    "When you switch accounts while agy is running in terminals",
                  )}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ask">
                    {msg("Restart idle sessions")}
                  </SelectItem>
                  <SelectItem value="restart">
                    {msg("Always restart")}
                  </SelectItem>
                  <SelectItem value="keep">{msg("Never restart")}</SelectItem>
                </SelectContent>
              </Select>
            </SettingRow>
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="border-t border-border py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}
      </div>
    </SettingsGroup>
  );
}

function SystemAccountRow({
  health,
  active,
  loading,
  busy,
  flow,
  code,
  setCode,
  submitting,
  error,
  signIn,
  save,
  readIdentity,
  answer,
  cancel,
  openLink,
}: {
  health?: AccountHealth;
  active: boolean;
  loading: boolean;
  busy: boolean;
  flow?: ReturnType<typeof useAccountLogin>["flow"];
  code: string;
  setCode: (code: string) => void;
  submitting: boolean;
  error: string;
  signIn: () => void;
  save: () => void;
  readIdentity: () => void;
  answer: () => void;
  cancel: () => void;
  openLink: (url: string) => void;
}) {
  const signedIn = health?.ok === true;
  const email = health?.identity?.email;
  const title = signedIn
    ? email || msg("Current agy login")
    : msg("Not signed in");
  const detail = signedIn
    ? email
      ? msg("Current agy login · not saved")
      : msg(
          "Show the account to see which one. macOS may ask to allow keychain access.",
        )
    : undefined;
  return (
    <div className="space-y-2 rounded-lg border border-border px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="break-all text-sm font-medium">
              {loading && !health ? msg("Loading accounts…") : title}
            </p>
            {active && (
              <span className="inline-flex items-center gap-1 rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                <Check className="size-3" />
                {msg("Active account")}
              </span>
            )}
          </div>
          {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
        </div>
        <div className="flex items-center gap-2">
          {signedIn && !email && (
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={readIdentity}
            >
              {msg("Show account")}
            </Button>
          )}
          {signedIn && email && (
            <Button size="xs" variant="outline" disabled={busy} onClick={save}>
              <Save />
              {msg("Save")}
            </Button>
          )}
          {!signedIn && (
            <Button size="xs" disabled={busy} onClick={signIn}>
              {msg("Sign in with Google")}
            </Button>
          )}
        </div>
      </div>
      <AntigravitySignInInline
        flow={flow}
        code={code}
        setCode={setCode}
        busy={submitting}
        error={error}
        onSubmit={answer}
        onCancel={cancel}
        onOpenLink={openLink}
      />
    </div>
  );
}

function SavedAccountRow({
  account,
  active,
  ready,
  busy,
  activate,
  signIn,
  remove,
  flow,
  code,
  setCode,
  submitting,
  error,
  answer,
  cancel,
  openLink,
}: {
  account: Account;
  active: boolean;
  ready: boolean;
  busy: boolean;
  activate: () => void;
  signIn: () => void;
  remove: () => void;
  flow?: ReturnType<typeof useAccountLogin>["flow"];
  code: string;
  setCode: (code: string) => void;
  submitting: boolean;
  error: string;
  answer: () => void;
  cancel: () => void;
  openLink: (url: string) => void;
}) {
  const health = useQuery({
    queryKey: ["account-health", "antigravity", account.id],
    queryFn: ({ signal }) =>
      api<AccountHealth>(
        "accounts/manage",
        { provider: "antigravity", action: "check", id: account.id },
        signal,
      ),
    enabled: ready,
    staleTime: 60_000,
    retry: false,
  });
  return (
    <div
      role={active ? undefined : "button"}
      tabIndex={active ? undefined : 0}
      aria-pressed={active}
      className={`space-y-2 rounded-lg border border-border px-3 py-3 ${active ? "" : "cursor-pointer hover:bg-accent/40"}`}
      onClick={() => {
        if (!active && !busy && ready) activate();
      }}
      onKeyDown={(event) => {
        if (!active && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          if (!busy && ready) activate();
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-all text-sm font-medium">
              {health.data?.identity?.email || account.name}
            </span>
            {active && (
              <span className="inline-flex items-center gap-1 rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
                <Check className="size-3" />
                {msg("Active account")}
              </span>
            )}
          </div>
          {health.isFetching ? (
            <p className="text-xs text-muted-foreground">
              {msg("Checking connection…")}
            </p>
          ) : health.data?.signInRequired ? (
            <p className="text-xs text-muted-foreground">
              {msg("Sign-in required")}
            </p>
          ) : health.error?.message ? (
            <p role="alert" className="text-xs text-destructive">
              {health.error.message}
            </p>
          ) : null}
        </div>
        {health.data?.signInRequired && active ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !ready}
            onClick={(event) => {
              event.stopPropagation();
              signIn();
            }}
          >
            {msg("Sign in again")}
          </Button>
        ) : !active ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={msg("Remove")}
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              remove();
            }}
          >
            <Trash2 className="size-4" />
          </Button>
        ) : null}
      </div>
      <AntigravitySignInInline
        flow={flow}
        code={code}
        setCode={setCode}
        busy={submitting}
        error={error}
        onSubmit={answer}
        onCancel={cancel}
        onOpenLink={openLink}
      />
    </div>
  );
}
