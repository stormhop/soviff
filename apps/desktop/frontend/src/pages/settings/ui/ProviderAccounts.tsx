import { SkeletonRows } from "../../../shared/ui/skeleton";
import { RefreshButton } from "@/components/ui/refresh-icon";
import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2, X } from "lucide-react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { isAntigravity } from "../../../entities/provider/model/types";
import { openSettingsScreen } from "../../../entities/workspace/model/workspace-actions";
import { api } from "../../../shared/api/client";
import {
  planLabel,
  formatUsageRefreshError,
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
import { AccountWindows } from "./AccountWindows";
import { useAccountLogin } from "../../../entities/provider/model/use-account-login";
import { AccountLoginButton, AccountLoginNotice } from "./ManagedLogin";
import { AntigravityAccounts } from "./AntigravityAccounts";
import { SettingsGroup } from "./SettingsGroup";
import { SettingRow } from "./SettingRow";
import { SettingsStatus } from "./SettingsItem";

const providers = [
  { id: "codex", name: "Codex" },
  { id: "claude", name: "Claude" },
  { id: "antigravity", name: "Antigravity" },
] as const;

type Account = { id: string; name: string; provider: string };
type Catalog = { accounts: Account[] | null; active: Record<string, string> };
const defaultAccount = { id: "", name: "System default" };

export function ProviderAccounts({provider}: {provider?: string}) {
  const query = useQuery({
    queryKey: ["provider-accounts"],
    queryFn: ({ signal }) => api<Catalog>("accounts/manage", {}, signal),
  });
  const pollClaudeUsage = useSettingsStore(
    (state) => state.settings.pollClaudeUsage,
  );
  const skipResetConfirmation = useSettingsStore((state) => state.settings.skipCodexResetConfirmation);
  const shareHistory = useSettingsStore(
    (state) => state.settings.shareCodexHistory,
  );
  const update = useSettingsStore((state) => state.updateSettings);
  const agents = useProvidersQuery(true);
  return (
    <>
      {query.isError && (
        <div className="mb-5 flex items-center justify-between gap-3">
          <p role="alert" className="text-sm text-destructive">
            {query.error.message}
          </p>
          <RefreshButton
            size="sm"
            variant="outline"
            pending={query.isFetching}
            onRefresh={() => query.refetch()}
          >
            {msg("Retry")}
          </RefreshButton>
        </div>
      )}
      {providers.filter(({id}) => !provider || id === provider).map(({ id, name }) => {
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
              single={!!provider}
              onCatalogReload={() => query.refetch()}
            />
          );
        }
        return (
          <ProviderAccountGroup
            single={!!provider}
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
      {provider !== "antigravity" && <SettingsGroup title={msg("Account settings")}>
        {provider !== "claude" && <SettingRow
          name="Share Codex history across accounts"
          detail={msg("Share Codex sessions between profiles added in Soviff.")}
          value={shareHistory}
          onSave={(value) => update({ shareCodexHistory: value === "true" })}
        />}
        {provider !== "claude" && <SettingRow
          name="Skip Codex reset confirmation"
          value={skipResetConfirmation}
          onSave={(value) => update({ skipCodexResetConfirmation: value === "true" })}
        />}
        {provider !== "codex" && <SettingRow
          name="Poll Claude usage"
          detail={msg(
            "Automatically refresh Claude rate limits for the active account.",
          )}
          value={pollClaudeUsage}
          onSave={(value) => update({ pollClaudeUsage: value === "true" })}
        />}
      </SettingsGroup>}
    </>
  );
}

function ProviderAccountGroup({
  single,
  id,
  name,
  agentId,
  ready,
  loading,
  catalog,
}: {
  single: boolean;
  id: (typeof providers)[number]["id"];
  name: string;
  agentId: string;
  ready: boolean;
  loading: boolean;
  catalog?: Catalog;
}) {
  const client = useQueryClient();
  const login = useAccountLogin(id, agentId);
  const [rename, setRename] = useState<typeof defaultAccount>();
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = catalog?.active[id] || "";
  const usage = useQuery({
    queryKey: ["status-usage", id],
    queryFn: ({ signal }) =>
      api<UsageData>("usage/read", { provider: id }, signal),
    enabled: !!catalog,
  });
  const currentUsage = usage.data?.account === active ? usage.data : undefined;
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
    try {
      await refreshProviderUsage(client, id);
    } catch (e) {
      setError(formatUsageRefreshError(id, e));
    }
  }

  return (
    <SettingsGroup
      id={id}
      actionInline
      title={single ? msg("Account profiles") :
        <span className="flex items-center gap-2">
          <AgentIcon agent={id} className="size-4" />
          {name}
        </span>
      }
      description={single ? undefined : msg(
        id === "claude"
          ? "Soviff can use your normal Claude login. Add accounts for quick switching without moving chat sessions."
          : "Use your system Codex login or add accounts to switch between them. New sessions use the active account.",
      )}
      action={
        <div className="flex items-center gap-1.5">
          {catalog && ready && (
            <RefreshButton
              aria-label={msg("{{v0}} rate limits", { v0: name }) + " · " + msg("Refresh")}
              variant="ghost"
              size="sm"
              onRefresh={refresh}
            >
              {msg("Refresh")}
            </RefreshButton>
          )}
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
      }
    >
      <AccountLoginNotice provider={id} login={login} />
      {!single && !ready && !loading && (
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
        <SkeletonRows label={msg("Loading accounts…")} rows={2} icon detail trailing />
      )}
      {catalog && (
        <div id={id + "-rate-limits"} className="divide-y divide-border">
          {[defaultAccount, ...accounts].map((account) => (
            <AccountRow
              key={account.id}
              account={account}
              provider={id}
              active={account.id === active}
              ready={ready}
              busy={busy || login.busy}
              windows={account.id === active ? currentUsage?.windows : usage.data?.accountWindows?.[account.id]}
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
                    title: msg("Remove {{v0}} from Soviff?", {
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
            <p className="py-3 text-xs text-muted-foreground">
              {msg("No saved ")}
              {name}
              {msg(
                " accounts. New chats use the system profile until you activate a saved account.",
              )}
            </p>
          )}
        </div>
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
  windows,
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
  windows?: UsageData["windows"];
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
    planLabel(displayedPlan),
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
      className="relative flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
    >
      <span aria-hidden="true" className={`size-3.5 rounded-full ${active ? "border-4 border-primary" : "border border-input"}`} />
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
        <span className="flex min-w-0 max-w-full items-center gap-1.5">
          <span className="truncate text-sm font-medium">{title}</span>
          {active && (
            <SettingsStatus tone="connected">{msg("Active")}</SettingsStatus>
          )}
        </span>
        {subtitle && subtitle !== account.name && (
          <span className="max-w-full truncate text-xs text-muted-foreground">
            {subtitle}
          </span>
        )}
        {!!metadata.length && (
          <span className="max-w-full truncate text-xs text-muted-foreground">
            {metadata.join(" · ")}
          </span>
        )}
      </button>
      <AccountWindows windows={windows} />
      {account.id && (
        <div className="relative flex items-center gap-0.5">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={busy}
            onClick={rename}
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
            aria-label={msg("Remove account")}
          >
            <Trash2 />
          </Button>
        </div>
      )}
    </div>
  );
}
