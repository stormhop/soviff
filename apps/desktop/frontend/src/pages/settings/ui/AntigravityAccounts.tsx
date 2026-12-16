import { osPlatform } from "../../../app/platform";
import { RefreshButton } from "@/components/ui/refresh-icon";
import { AccountWindows } from "./AccountWindows";
import type { UsageData } from "../../../shared/api/provider-usage";
import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Save, Trash2 } from "lucide-react";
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
  single,
  onCatalogReload,
}: {
  catalog?: Catalog;
  agentId: string;
  ready: boolean;
  loading: boolean;
  single: boolean;
  onCatalogReload: () => Promise<unknown>;
}) {
  const client = useQueryClient();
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
  const usage = useQuery({
    queryKey: ["status-usage", "antigravity"],
    queryFn: ({ signal }) => api<UsageData>("usage/read", { provider: "antigravity" }, signal),
    enabled: !!catalog,
  });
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
      await Promise.all([auth.refetch(), system.refetch(), onCatalogReload()]);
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
      void onCatalogReload();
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
      void onCatalogReload();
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
      title={single ? msg("Sign-in methods") :
        <span className="flex items-center gap-2">
          <span aria-hidden="true">
            <AgentIcon agent="antigravity" className="size-4" />
          </span>
          Antigravity
        </span>
      }
      description={msg(
        "Use a Google account, Gemini API key, or gcloud credentials.",
      )}
      action={
        <div className="flex flex-wrap items-center gap-1.5">
          <RefreshButton
            variant="outline"
            size="icon-xs"
            aria-label={msg("Refresh accounts")}
            disabled={busy}
            pending={auth.isFetching}
            onRefresh={refresh}
          />
          {state && googleMethod && system.data?.ok && (
            <Button
              size="xs"
              variant="default"
              disabled={busy || login.busy || !methodReady}
              onClick={() => void login.start()}
            >
              <Plus />
              {msg("Add account")}
            </Button>
          )}
        </div>
      }
    >
      <div
        id={auth.isError || (state && !googleMethod) ? "antigravity-rate-limits" : undefined}
        className="space-y-0 py-2"
      >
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
              <SelectContent className="antigravity-auth-method-picker w-80">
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
        {state &&
          (selectedMethod === "oauth-business" ||
            selectedMethod === "agent-platform") && (
            <div className="space-y-2 pb-3">
              <div
                className="cloud-fields"
                onBlur={(event) => {
                  if (
                    selectedMethod === "agent-platform" &&
                    !event.currentTarget.contains(event.relatedTarget) &&
                    (projectDraft !== (state.config.gcpProject ?? "") ||
                      locationDraft !== (state.config.gcpLocation ?? ""))
                  ) {
                    void saveAuth({
                      method: selectedMethod,
                      gcpProject: projectDraft,
                      gcpLocation: locationDraft,
                    });
                  }
                }}
              >
                <label>
                  {msg(
                    selectedMethod === "oauth-business"
                      ? "Google Cloud project ID"
                      : "Google Cloud project ID (optional)",
                  )}
                  <Input
                    value={projectDraft}
                    disabled={busy}
                    onChange={(event) => setProjectDraft(event.target.value)}
                  />
                </label>
                <label>
                  {msg(
                    selectedMethod === "oauth-business"
                      ? "Google Cloud location"
                      : "Google Cloud location (optional)",
                  )}
                  <Input
                    value={locationDraft}
                    disabled={busy}
                    onChange={(event) => setLocationDraft(event.target.value)}
                  />
                </label>
              </div>
              {selectedMethod === "oauth-business" && (
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    disabled={
                      busy || !projectDraft.trim() || !locationDraft.trim()
                    }
                    onClick={() =>
                      void saveAuth({
                        method: selectedMethod,
                        gcpProject: projectDraft.trim(),
                        gcpLocation: locationDraft.trim(),
                      })
                    }
                  >
                    {msg("Save sign-in method")}
                  </Button>
                </div>
              )}
              {selectedMethod === "agent-platform" && (
                <p role="status" className="text-xs text-muted-foreground">
                  {state.detection.adc
                    ? msg("Google Cloud credentials detected.")
                    : msg("No Google Cloud credentials detected.")}
                  {state.detection.project
                    ? ` · ${state.detection.project}`
                    : ""}
                  {state.detection.location
                    ? ` · ${state.detection.location}`
                    : ""}
                </p>
              )}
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
              <h3
                id="antigravity-rate-limits"
                className="text-sm font-semibold"
              >
                {msg("Accounts")}
              </h3>
            </div>
            {!selectedAccount && (
              <SystemAccountRow
                windows={usage.data?.accountWindows?.[""]}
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
                windows={
                  account.id === selectedAccount &&
                  usage.data?.account === active
                    ? usage.data.windows
                    : usage.data?.accountWindows?.[account.id]
                }
                account={account}
                active={account.id === selectedAccount}
                ready={ready}
                busy={busy || login.busy}
                activate={() => void change("select", account.id)}
                signIn={() => void login.start(account.id)}
                remove={async () => {
                  if (
                    await confirmAction({
                      title: msg("Remove {{v0}} from Soviff?", {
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
  windows,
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
  windows?: UsageData["windows"];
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
          osPlatform === "win" ? "Show the account to see which one." : "Show the account to see which one. macOS may ask to allow keychain access.",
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
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Check className="size-3" />
                {msg("Active")}
              </span>
            )}
          </div>
          {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
        </div>
        <AccountWindows windows={windows} />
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
  windows,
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
  windows?: UsageData["windows"];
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
    <div className="space-y-2 rounded-lg border border-border px-3 py-3">
      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <span aria-hidden="true" className={`size-3.5 rounded-full ${active ? "border-4 border-primary" : "border border-input"}`} />
        <div className="min-w-0 flex-1 space-y-1">
          <button type="button" aria-pressed={active} disabled={busy || !ready}
            onClick={() => { if (!active) activate(); }}
            className="flex max-w-full flex-wrap items-center gap-2 text-left after:absolute after:inset-0">
            <span className="break-all text-sm font-medium">{health.data?.identity?.email || account.name}</span>
            {active && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Check className="size-3" />{msg("Active")}</span>}
          </button>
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
        <AccountWindows windows={windows} />
        {health.data?.signInRequired && active ? (
          <Button
            size="sm"
            variant="outline"
            className="relative"
            disabled={busy || !ready}
            onClick={signIn}
          >
            {msg("Sign in again")}
          </Button>
        ) : !active ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={msg("Remove")}
            className="relative"
            disabled={busy}
            onClick={remove}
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
