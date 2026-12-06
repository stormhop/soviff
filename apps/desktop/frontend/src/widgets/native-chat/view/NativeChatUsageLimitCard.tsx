import { currentLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  Clock,
  MoreHorizontal,
  Play,
  RotateCcw,
  Users,
} from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { api } from "../../../shared/api/client";
import { refreshProviderUsage, type UsageData } from "../../../shared/api/provider-usage";
import { useCodexUsageReset } from "../../../shared/api/use-codex-usage-reset";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useRouterStore } from "../../../shared/router/hash-router";

type AccountCatalog = {
  accounts: Array<{ id: string; provider: string; name: string }>;
  active: Record<string, string>;
};

function formatClock(ms: number) {
  return new Date(ms).toLocaleTimeString(currentLanguage(), { hour: "numeric", minute: "2-digit" });
}

function formatDay(ms: number) {
  return new Date(ms).toLocaleString(currentLanguage(), { weekday: "short", hour: "numeric", minute: "2-digit" });
}

function GaugeMaxIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <path d="M3.34 19a10 10 0 1 1 17.32 0" />
      <path d="m12 14 5-5" />
      <path d="M19 6l1.5-1.5" />
    </svg>
  );
}

export function NativeChatUsageLimitCard({
  threadId,
  providerKind,
  agentName,
  resetAt,
  autoAt,
  windowKind,
  account,
  errorText,
  canHandoff,
  onContinue,
  onHandoff,
  onError,
  joined = true,
}: {
  threadId: string;
  providerKind: string;
  agentName: string;
  resetAt?: string;
  autoAt?: string;
  windowKind?: string;
  account?: string;
  errorText?: string;
  canHandoff: boolean;
  onContinue: () => void;
  onHandoff: () => void;
  onError: (msg: string) => void;
  joined?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [showDetails, setShowDetails] = useState(false);
  const [copied, setCopied] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [resetApplied, setResetApplied] = useState(false);
  const autoContinue = useSettingsStore((s) => s.settings.chatAutoContinue);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const queryClient = useQueryClient();

  const resetMs = resetAt ? Date.parse(resetAt) : NaN;
  const autoMs = autoAt ? Date.parse(autoAt) : NaN;
  const hasReset = Number.isFinite(resetMs);
  const ready = resetApplied || hasReset && resetMs <= now;

  useEffect(() => {
    if (!hasReset || ready) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasReset, ready]);

  const accountProvider =
    providerKind === "codex" || providerKind === "claude"
      ? providerKind
      : providerKind === "acp"
        ? "antigravity"
        : "";

  const accountsQuery = useQuery({
    queryKey: ["provider-accounts"],
    enabled: Boolean(accountProvider),
    queryFn: () => api<AccountCatalog>("accounts/manage", { action: "list" }),
  });

  const { data: codexUsage } = useQuery({
    queryKey: ["status-usage", "codex"],
    enabled: providerKind === "codex",
    queryFn: ({ signal }) => api<UsageData>("usage/read", { provider: "codex" }, signal),
  });
  const activeCodexAccount = accountsQuery.data?.active?.codex ?? "";
  const canResetCodex = providerKind === "codex" && Boolean(accountsQuery.data) && activeCodexAccount === (account ?? "");
  const codexReset = useCodexUsageReset(
    canResetCodex && codexUsage?.account === activeCodexAccount ? codexUsage : undefined,
    now,
    onError,
  );
  useEffect(() => {
    if (canResetCodex) void refreshProviderUsage(queryClient, "codex").catch(() => {});
  }, [canResetCodex, queryClient]);

  const otherAccounts = useMemo(() => {
    if (!accountProvider || !accountsQuery.data) return [];
    const activeId = accountsQuery.data.active?.[accountProvider] || "";
    const configured = (accountsQuery.data.accounts || []).filter(
      (a) => a.provider === accountProvider,
    );
    const list: Array<{ id: string; name: string }> = [];
    if (activeId !== "") {
      list.push({ id: "", name: msg("System default") });
    }
    for (const acc of configured) {
      if (acc.id !== activeId) list.push({ id: acc.id, name: acc.name });
    }
    return list;
  }, [accountProvider, accountsQuery.data]);

  async function switchAccount(targetId: string) {
    if (!accountProvider || switching) return;
    setSwitching(true);
    try {
      await api("accounts/manage", {
        action: "select",
        provider: accountProvider,
        id: targetId,
      });
      await queryClient.invalidateQueries({ queryKey: ["provider-accounts"] });
      await queryClient.invalidateQueries({ queryKey: ["status-usage"] });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setSwitching(false);
    }
  }

  async function toggleAutoContinue() {
    if (cancelling) return;
    setCancelling(true);
    try {
      if (autoAt && autoContinue) {
        await api("thread/cancel-auto-continue", { id: threadId });
      } else if (!autoContinue) {
        await updateSettings({ chatAutoContinue: true });
      } else {
        useRouterStore.getState().navigate({ screen: "settings", settingsSection: "chat-ui" });
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setCancelling(false);
    }
  }

  async function copyError() {
    const text = [
      `${agentName} usage limit hit`,
      resetAt ? `Reset at: ${resetAt}` : "",
      errorText || "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text.slice(0, 64000));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {}
  }

  const sameDay = (ms: number) => new Date(ms).toDateString() === new Date(now).toDateString();
  const autoPending = autoContinue && Number.isFinite(autoMs) && autoMs > now;
  const title = ready
    ? resetApplied || hasReset
      ? msg("{{agent}} is back", { agent: agentName })
      : msg("{{agent}} can continue now", { agent: agentName })
    : msg("{{agent}} limit hit", { agent: agentName });
  const subline = ready
    ? null
    : autoPending
      ? sameDay(autoMs)
        ? msg("Auto at {{time}}", { time: formatClock(autoMs) })
        : msg("Auto {{time}}", { time: formatDay(autoMs) })
      : hasReset
        ? sameDay(resetMs)
          ? msg("Back at {{time}}", { time: formatClock(resetMs) })
          : msg("Back {{time}}", { time: formatDay(resetMs) })
        : null;

  return (
    <div
      data-native-chat-usage-card="true"
      data-native-chat-joined-card={joined ? "true" : undefined}
      role="status"
      aria-label={[title, subline].filter(Boolean).join(". ")}
      className={`native-chat-usage-card @container mx-auto w-full max-w-(--chat-content-max-width) border border-chat-composer-border bg-muted text-xs ${
        joined ? "rounded-t-xl border-b-0" : "mb-2 rounded-xl"
      }`}
    >
      <div className="flex min-h-8 items-center gap-2 py-[5px] pr-2.5 pl-3.5">
        {ready ? (
          <Check aria-hidden="true" className="size-3.5 shrink-0 text-status-success" />
        ) : (
          <GaugeMaxIcon className="size-3.5 shrink-0 text-status-warning-text" />
        )}
        <div
          aria-hidden="true"
          className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 leading-tight"
        >
          <span className="max-w-full truncate font-semibold text-chat-foreground">{title}</span>
          {subline ? (
            <span className="min-w-0 whitespace-nowrap text-chat-foreground-faint tabular-nums">{subline}</span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {ready && (
            <Button size="xs" onClick={onContinue}>
              <Play className="size-3" />{msg("Continue")}</Button>
          )}
          {!ready && codexReset.available && (
            <Button
              size="xs"
              variant="outline"
              disabled={codexReset.busy}
              onClick={() => void codexReset.run().then((restored) => {
                if (restored) setResetApplied(true);
              })}
            >
              <RotateCcw className="size-3" />
              {codexReset.busy ? msg("Using reset…") : codexReset.label}
            </Button>
          )}
          {otherAccounts.length === 1 && (
            <Button
              size="xs"
              variant="outline"
              disabled={switching}
              onClick={() => void switchAccount(otherAccounts[0].id)}
            >
              <Users className="size-3" />{msg("Switch to ")}{otherAccounts[0].name}
            </Button>
          )}
          {otherAccounts.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="xs" variant="outline" disabled={switching}>
                  <Users className="size-3" />{msg("Switch account")}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {otherAccounts.map((acc) => (
                  <DropdownMenuItem
                    key={acc.id || "default"}
                    onSelect={() => void switchAccount(acc.id)}
                  >
                    {acc.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {!ready && hasReset && (
            <Hint
              label={
                autoContinue && autoAt
                  ? msg("Cancel auto-continue at {{v0}}", { v0: formatClock(autoMs) })
                  : msg("Auto-continue on reset")
              }
            >
              <Button
                size="icon-xs"
                variant={autoContinue && autoAt ? "secondary" : "ghost"}
                aria-pressed={Boolean(autoContinue && autoAt)}
                aria-label={msg("Toggle auto-continue on reset")}
                disabled={cancelling}
                onClick={() => void toggleAutoContinue()}
              >
                <Clock className="size-3.5" />
              </Button>
            </Hint>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-xs" variant="ghost" aria-label={msg("Usage limit actions")}>
                <MoreHorizontal className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {canHandoff && (
                <DropdownMenuItem onSelect={onHandoff}>{msg("Hand off to agent")}</DropdownMenuItem>
              )}
              {errorText && (
                <DropdownMenuItem onSelect={() => setShowDetails((v) => !v)}>
                  {showDetails ? msg("Hide details") : msg("Show details")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={() => void copyError()}>
                {copied ? msg("Copied") : msg("Copy error")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  useRouterStore.getState().navigate({ screen: "settings", settingsSection: "chat-ui" })
                }
              >
                {msg("Auto-continue settings…")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {showDetails && errorText && (
        <button
          type="button"
          aria-expanded="true"
          onClick={() => setShowDetails(false)}
          className="mt-2 inline-flex items-center gap-1 text-[12px] text-chat-foreground-faint hover:text-chat-foreground"
        >
          {msg("Details")}
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      )}
      {showDetails && errorText && (
        <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-chat-code-surface p-2 font-mono text-[11px] text-chat-foreground-faint">
          {errorText}
        </pre>
      )}
    </div>
  );
}
