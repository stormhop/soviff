import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { isAntigravity } from "../../../entities/provider/model/types";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { api } from "../../../shared/api/client";
import {
  refreshProviderUsage,
  type UsageData,
} from "../../../shared/api/provider-usage";
import {
  useProvidersQuery,
  type AgentHealth,
} from "../../../shared/api/query-client";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Button } from "../../../shared/ui/button";
import { confirmAction } from "../../../shared/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../../../shared/ui/dialog";
import { Input } from "../../../shared/ui/input";
import { UsageMeter } from "../../../widgets/status-bar/UsageMeter";
import {
  quotaPercent,
  quotaPeriod,
  resetTime,
} from "../../../widgets/status-bar/usage-format";
import { useAccountLogin } from "../../../entities/provider/model/use-account-login";
import { AccountLoginButton, AccountLoginNotice } from "./ManagedLogin";
import { AntigravityAccounts } from "./AntigravityAccounts";
import { SettingsGroup } from "./SettingsGroup";
import { SettingRow } from "./SettingRow";

const providers = [
  { id: "codex", name: "Codex" },
  { id: "claude", name: "Claude" },
  { id: "antigravity", name: "Antigravity" },
] as const;

type Account = { id: string; name: string; provider: string };
type Catalog = { accounts: Account[] | null; active: Record<string, string> };
const defaultAccount = { id: "", name: "System default" };

export function ProviderAccounts() {
  const query = useQuery({
    queryKey: ["provider-accounts"],
    queryFn: ({ signal }) => api<Catalog>("accounts/manage", {}, signal),
  });
  const agents = useProvidersQuery(true);
  return (
    <>
      {query.isError && (
        <div className="mb-5 flex items-center justify-between gap-3">
          <p role="alert" className="text-sm text-destructive">
            {query.error.message}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void query.refetch()}
          >
            {msg("Retry")}
          </Button>
        </div>
      )}
      {providers.map(({ id, name }) => {
        const agent =
          agents.data?.find((p) => p.id === id) ??
          agents.data?.find((p) =>
            id === "antigravity" ? isAntigravity(p) : p.kind === id,
          );
        if (id === "antigravity") {
          return (
            <AntigravityAccounts
              key={id}
              catalog={query.data}
              agentId={agent?.id || id}
              ready={Boolean(agent?.ready)}
              loading={query.isPending || agents.isPending}
              onCatalogReload={() => void query.refetch()}
            />
          );
        }
        return (
          <ProviderAccountGroup
            key={id}
            id={id}
            name={name}
            agentId={agent?.id || id}
            ready={Boolean(agent?.ready)}
            loading={query.isPending || agents.isPending}
            catalog={query.data}
          />
        );
      })}
    </>
  );
}

function ProviderAccountGroup({
  id,
  name,
  agentId,
  ready,
  loading,
  catalog,
}: {
  id: (typeof providers)[number]["id"];
  name: string;
  agentId: string;
  ready: boolean;
  loading: boolean;
  catalog?: Catalog;
}) {
  const client = useQueryClient();
  const remaining = useSettingsStore((state) => state.settings.usageRemaining);
  const terminalPolicy = useSettingsStore(
    (state) => state.settings.claudeAccountSwitchRunningSessions,
  );
  const pollClaudeUsage = useSettingsStore(
    (state) => state.settings.pollClaudeUsage,
  );
  const shareHistory = useSettingsStore(
    (state) => state.settings.shareCodexHistory,
  );
  const update = useSettingsStore((state) => state.updateSettings);
  const login = useAccountLogin(id, agentId);
  const [rename, setRename] = useState<typeof defaultAccount>();
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const active = catalog?.active[id] || "";
  const usage = useQuery({
    queryKey: ["status-usage", id],
    queryFn: ({ signal }) =>
      api<UsageData>("usage/read", { provider: id }, signal),
    enabled: !!catalog,
  });
  const currentUsage = usage.data?.account === active ? usage.data : undefined;
  const windows = currentUsage?.windows || [];
  const accounts = catalog?.accounts?.filter((a) => a.provider === id) || [];

  async function change(action: string, accountId: string, nextName?: string) {
    setError("");
    setBusy(true);
    try {
      const next = await api<Catalog>("accounts/manage", {
        provider: id,
        action,
        id: accountId,
        name: nextName,
      });
      client.setQueryData(["provider-accounts"], next);
      if (action === "rename") setRename(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setError("");
    setRefreshing(true);
    try {
      await refreshProviderUsage(client, id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <SettingsGroup
      id={id}
      title={
        <span className="flex items-center gap-2">
          <AgentIcon agent={id} className="size-4" />
          {name}
        </span>
      }
      description={msg(
        id === "claude"
          ? "Hunklo can use your normal Claude login. Add accounts for quick switching without moving chat sessions."
          : "Use your system Codex login or add accounts to switch between them. New sessions use the active account.",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pt-4 pb-3">
        <div className="min-w-0 flex-1 basis-52">
          <h3 className="text-sm font-semibold">{msg("Accounts")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {msg(
              "Showing accounts for this device. New accounts are added here.",
            )}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <AccountLoginButton
            add
            copyMenu={id === "claude"}
            busy={!catalog || !ready || busy || login.busy}
            pending={
              login.flow?.phase === "waiting" &&
              !accounts.some(
                (account) => account.id === login.flow?.accountId,
              ) &&
              !!login.flow.accountId
            }
            start={(copy) => void login.start(undefined, copy)}
          />
          {login.flow?.phase === "waiting" && (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => void login.cancel()}
            >
              <X />
              {msg("Cancel")}
            </Button>
          )}
        </div>
      </div>
      <AccountLoginNotice provider={id} login={login} />
      {!ready && !loading && (
        <SettingRow
          name="CLI unavailable"
          detail={msg("Set up {{v0}} to sign in or refresh usage.", {
            v0: name,
          })}
        >
          <Button
            size="sm"
            variant="outline"
            onClick={() => openSettingsScreen("agents", agentId)}
          >
            {msg("Open agent settings")}
          </Button>
        </SettingRow>
      )}
      {loading && !catalog && (
        <p role="status" className="py-3 text-sm text-muted-foreground">
          {msg("Loading accounts…")}
        </p>
      )}
      {catalog && (
        <div className="space-y-2 pb-3">
          {[defaultAccount, ...accounts].map((account) => (
            <AccountRow
              key={account.id}
              account={account}
              provider={id}
              active={account.id === active}
              ready={ready}
              busy={busy || login.busy}
              plan={account.id === active ? currentUsage?.plan : undefined}
              activate={() => void change("select", account.id)}
              signIn={(copy) => void login.start(account.id, copy)}
              rename={() => {
                setError("");
                setRename(account);
                setLabel(account.name);
              }}
              remove={async () => {
                if (
                  await confirmAction({
                    title: msg("Remove {{v0}} from Hunklo?", {
                      v0: account.name,
                    }),
                    confirmLabel: msg("Remove"),
                    destructive: true,
                  })
                ) {
                  await change("remove", account.id);
                }
              }}
            />
          ))}
          {!accounts.length && (
            <p className="rounded-lg border border-dashed border-border px-3 py-3 text-xs leading-relaxed text-muted-foreground">
              {msg("No saved ")}
              {name}
              {msg(
                " accounts. New chats use the system profile until you activate a saved account.",
              )}
            </p>
          )}
        </div>
      )}
      {catalog && ready && (
        <SettingRow
          name={`${name} rate limits`}
          anchor={id + "-rate-limits"}
          detail={
            refreshing
              ? msg("Checking usage…")
              : windows.length
                ? undefined
                : msg("No usage data yet")
          }
        >
          <Button
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw className={refreshing ? "animate-spin" : undefined} />{" "}
            {msg("Refresh")}
          </Button>
        </SettingRow>
      )}
      {!!windows.length && (
        <ul
          className="space-y-2 border-t border-border py-3"
          aria-label={msg("{{v0}} rate limits", { v0: name })}
        >
          {windows.map((window, index) => {
            const label = window.label || quotaPeriod(window) || msg("Usage");
            const percent = quotaPercent(window, remaining);
            const reset = resetTime(window.resetsAt, Date.now());
            return (
              <li
                key={index}
                className="flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span>
                  {label}
                  {reset && (
                    <span className="text-muted-foreground">
                      {" "}
                      {msg("· Resets ")}
                      {reset === "now"
                        ? msg("now")
                        : msg("in {{v0}}", { v0: reset })}
                    </span>
                  )}
                </span>
                <span className="inline-flex items-center gap-2">
                  <UsageMeter
                    value={percent}
                    usedPercent={window.usedPercent}
                    label={label}
                  />
                  <span className="w-20 text-right tabular-nums">
                    {percent}% {remaining ? msg("left") : msg("used")}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {id === "codex" && (
        <SettingRow
          name="Share Codex history across accounts"
          detail={msg("Share Codex sessions between profiles added in Hunklo.")}
          value={shareHistory}
          onSave={(value) => update({ shareCodexHistory: value === "true" })}
        />
      )}
      {id === "claude" && (
        <SettingRow
          name="When you switch accounts while Claude is running in terminals"
          detail={msg(
            "Idle resumable sessions move automatically. Busy sessions or ones without a saved chat stay running with an option to restart.",
          )}
          value={terminalPolicy}
          options={[
            ["ask", "Restart idle sessions"],
            ["restart", "Always restart"],
            ["keep", "Never restart"],
          ]}
          onSave={(value) =>
            update({
              claudeAccountSwitchRunningSessions:
                value as typeof terminalPolicy,
            })
          }
        />
      )}
      {id === "claude" && (
        <SettingRow
          name="Poll Claude usage"
          detail={msg(
            "Automatically refresh Claude rate limits for the active account.",
          )}
          value={pollClaudeUsage}
          onSave={(value) => update({ pollClaudeUsage: value === "true" })}
        />
      )}
      {error && !rename && (
        <p
          role="alert"
          className="border-t border-border py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {rename && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setRename(undefined);
          }}
        >
          <DialogContent size="form">
            <DialogTitle>{msg("Rename account")}</DialogTitle>
            <DialogDescription>
              {msg("Change the name shown for this ")}
              {name}
              {msg(" account.")}
            </DialogDescription>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy && label.trim())
                  void change("rename", rename.id, label);
              }}
            >
              <Input
                autoFocus
                aria-label={msg("Account name")}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setRename(undefined)}
                >
                  {msg("Cancel")}
                </Button>
                <Button
                  type="submit"
                  disabled={
                    busy || !label.trim() || label.trim() === rename.name
                  }
                >
                  {msg("Save")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </SettingsGroup>
  );
}

function AccountRow({
  account,
  provider,
  active,
  ready,
  busy,
  plan,
  activate,
  signIn,
  rename,
  remove,
}: {
  account: typeof defaultAccount;
  provider: string;
  active: boolean;
  ready: boolean;
  busy: boolean;
  plan?: string;
  activate: () => void;
  signIn: (copy?: boolean) => void;
  rename: () => void;
  remove: () => void;
}) {
  const healthKey = ["account-health", provider, account.id];
  const health = useQuery({
    queryKey: healthKey,
    queryFn: ({ signal }) =>
      api<AgentHealth>(
        "accounts/manage",
        { provider, id: account.id, action: "check" },
        signal,
      ),
    enabled: ready,
    staleTime: 60_000,
    retry: false,
  });
  const identity = health.data?.identity;
  const displayedPlan =
    identity?.plan && identity.plan !== "unknown" ? identity.plan : plan;
  const metadata = [
    identity?.organization,
    displayedPlan?.replaceAll("_", " "),
    identity?.method === "apiKey" || identity?.method === "api_key"
      ? "API key"
      : undefined,
  ].filter(Boolean);
  const detail =
    identity?.email ||
    (health.isFetching
      ? msg("Checking connection…")
      : health.error?.message ||
        (health.data?.ok
          ? msg("Signed in")
          : health.data?.signInRequired
            ? msg("Sign-in required")
            : health.data?.detail));
  const title = account.id
    ? account.name
    : provider === "claude" && identity?.email
      ? msg("System default ({{email}})", { email: identity.email })
      : msg("System default");
  const subtitle =
    !account.id && provider === "claude"
      ? msg("Use your current Claude login on this device.")
      : detail;
  const requiresSignIn = health.data?.signInRequired;
  return (
    <div
      id={account.id || `${provider}-system-default`}
      className={`relative flex min-w-0 flex-wrap items-center justify-between gap-2.5 rounded-md border px-3 py-2.5 ${active ? "border-foreground/20 bg-accent/15" : "border-border/70 hover:bg-accent/10"}`}
    >
      <button
        type="button"
        aria-pressed={active}
        aria-label={title}
        disabled={
          busy ||
          !ready ||
          (!!account.id && provider === "claude" && requiresSignIn)
        }
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-sm text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          if (!active) activate();
        }}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-medium">{title}</span>
          {active && (
            <span className="inline-flex items-center gap-1 rounded bg-primary px-1.5 py-0.5 text-xs font-medium text-primary-foreground">
              <Check className="size-2.5" />
              {msg("Active")}
            </span>
          )}
        </span>
        {subtitle && subtitle !== account.name && (
          <span className="truncate text-xs text-muted-foreground">
            {subtitle}
          </span>
        )}
        {!!metadata.length && (
          <span className="truncate text-xs text-muted-foreground">
            {metadata.join(" · ")}
          </span>
        )}
      </button>
      {account.id && (
        <div className="relative flex items-center gap-0.5">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={busy}
            onClick={rename}
            title={msg("Rename account")}
            aria-label={msg("Rename account")}
          >
            <Pencil />
          </Button>
          {ready && (
            <AccountLoginButton
              copyMenu={provider === "claude"}
              busy={busy}
              start={signIn}
            />
          )}
          <Button
            size="icon-xs"
            variant="ghost-muted-destructive"
            disabled={busy}
            onClick={remove}
            title={msg("Remove account")}
            aria-label={msg("Remove account")}
          >
            <Trash2 />
          </Button>
        </div>
      )}
    </div>
  );
}
