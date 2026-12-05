import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, MoreHorizontal, Plus, RefreshCw } from "lucide-react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { Input } from "../../../shared/ui/input";
import { UsageMeter } from "../../../widgets/status-bar/UsageMeter";
import {
  quotaPercent,
  quotaPeriod,
  resetTime,
} from "../../../widgets/status-bar/usage-format";
import { AccountSignIn } from "./AccountSignIn";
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
  const pollClaudeUsage = useSettingsStore(
    (state) => state.settings.pollClaudeUsage,
  );
  const shareHistory = useSettingsStore(
    (state) => state.settings.shareCodexHistory,
  );
  const update = useSettingsStore((state) => state.updateSettings);
  const [signIn, setSignIn] = useState<
    typeof defaultAccount | null | undefined
  >(null);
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
      description={msg("Hunklo can use your existing {{v0}} sign-in. Add separate profiles to switch accounts without signing out. Each profile keeps its sign-in on this device.", { v0: name })}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pt-4 pb-3">
        <div className="min-w-0 flex-1 basis-52">
          <h3 className="text-sm font-semibold">{msg("Accounts")}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{msg("System and saved profiles on this device.")}</p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={!catalog || !ready || busy}
          onClick={() => setSignIn(undefined)}
        >
          <Plus />{msg(" Add account")}</Button>
      </div>
      {!ready && !loading && (
        <SettingRow
          name="CLI unavailable"
          detail={msg("Set up {{v0}} to sign in or refresh usage.", { v0: name })}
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
        <p role="status" className="py-3 text-sm text-muted-foreground">{msg("Loading accounts…")}</p>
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
              busy={busy}
              plan={account.id === active ? currentUsage?.plan : undefined}
              activate={() => void change("select", account.id)}
              signIn={() => setSignIn(account)}
              rename={() => {
                setError("");
                setRename(account);
                setLabel(account.name);
              }}
              remove={async () => {
                if (
                  await confirmAction({
                    title: msg("Remove {{v0}} from Hunklo?", { v0: account.name }),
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
            <p className="rounded-lg border border-dashed border-border px-3 py-3 text-xs leading-relaxed text-muted-foreground">{msg("No saved ")}{name}{msg(" accounts. New chats use the system profile until you activate a saved account.")}</p>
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
            <RefreshCw className={refreshing ? "animate-spin" : undefined} />{" "}{msg("Refresh")}</Button>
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
                      {" "}{msg("· Resets ")}{reset === "now" ? msg("now") : msg("in {{v0}}", { v0: reset })}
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
          name="Poll Claude usage"
          detail={msg("Automatically refresh Claude rate limits for the active account.")}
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
      {signIn !== null && (
        <AccountSignIn
          provider={id}
          providerName={name}
          account={signIn}
          close={() => setSignIn(null)}
          changed={(accountId, signedIn) => {
            void client.invalidateQueries({ queryKey: ["provider-accounts"] });
            if (!signedIn) return;
            void client.invalidateQueries({
              queryKey: ["account-health", id, accountId],
            });
            if (accountId === active) {
              void client.invalidateQueries({
                queryKey: ["agent-health", agentId],
              });
              void client.invalidateQueries({ queryKey: ["models", agentId] });
              void client.invalidateQueries({ queryKey: ["usage-poll", id] });
            }
          }}
        />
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
            <DialogDescription>{msg("Change the name shown for this ")}{name}{msg(" account.")}</DialogDescription>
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
  signIn: () => void;
  rename: () => void;
  remove: () => void;
}) {
  const client = useQueryClient();
  const [reading, setReading] = useState(false);
  const [identityError, setIdentityError] = useState("");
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
            ? "Sign-in required"
            : health.data?.detail));
  const mayReadKeychain =
    provider === "antigravity" &&
    !account.id &&
    health.data?.ok &&
    !identity?.email;

  async function readIdentity() {
    setReading(true);
    setIdentityError("");
    try {
      const details = await api<AgentHealth>("accounts/manage", {
        provider,
        action: "read-system-identity",
      });
      client.setQueryData(healthKey, details);
      if (!details.identity?.email)
        setIdentityError(msg("Email is unavailable for this sign-in."));
    } catch (error) {
      setIdentityError((error as Error).message);
    } finally {
      setReading(false);
    }
  }
  return (
    <div
      id={account.id || `${provider}-system-default`}
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background/35 px-3 py-3"
    >
      <div className="min-w-0 flex-1 basis-36 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium break-all">{account.name}</span>
          {active && (
            <span className="inline-flex items-center gap-1 rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">
              <Check className="size-3" />{msg(" Active")}</span>
          )}
        </div>
        {detail && (
          <p className="text-xs break-all text-muted-foreground">{detail}</p>
        )}
        {metadata.length > 0 && (
          <p className="text-xs break-words capitalize text-muted-foreground">
            {metadata.join(" · ")}
          </p>
        )}
        {identityError && (
          <p role="status" className="text-xs text-muted-foreground">
            {identityError}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!active && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !ready}
            onClick={activate}
          >
            {msg("Activate")}
          </Button>
        )}
        {ready &&
          (health.data?.signInRequired || (!health.data && account.id)) && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={signIn}
            >
              {msg("Sign in")}
            </Button>
          )}
        {(ready || account.id) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={msg("Actions for {{v0}}", { v0: account.name })}
                disabled={busy}
              >
                {health.isFetching ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <MoreHorizontal />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {mayReadKeychain && (
                <DropdownMenuItem
                  disabled={reading}
                  onSelect={() => void readIdentity()}
                >
                  {msg("Read account email…")}
                </DropdownMenuItem>
              )}
              {ready && (
                <DropdownMenuItem
                  disabled={health.isFetching}
                  onSelect={() => void health.refetch()}
                >
                  {msg("Check connection")}
                </DropdownMenuItem>
              )}
              {ready && (
                <DropdownMenuItem onSelect={signIn}>
                  {health.data?.ok ? msg("Sign in again…") : msg("Sign in…")}
                </DropdownMenuItem>
              )}
              {account.id && (
                <DropdownMenuItem onSelect={rename}>{msg("Rename…")}</DropdownMenuItem>
              )}
              {account.id && (
                <DropdownMenuItem variant="destructive" onSelect={remove}>{msg("Remove…")}</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}
