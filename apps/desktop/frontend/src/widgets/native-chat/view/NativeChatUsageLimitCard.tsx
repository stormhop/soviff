import { currentLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MessageSquarePlus,
  MoreHorizontal,
  Play,
  RotateCcw,
  Settings,
  Users,
} from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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

function formatCountdown(targetMs: number, nowMs: number) {
  const diffSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (hours > 0) return msg("{{hours}}h {{minutes}}m", { hours, minutes: mins });
  if (mins > 0) return msg("{{minutes}}m {{seconds}}s", { minutes: mins, seconds: secs });
  return msg("{{value}}s", { value: secs });
}

function formatClock(ms: number) {
  return new Date(ms).toLocaleTimeString(currentLanguage(), { hour: "2-digit", minute: "2-digit" });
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
      list.push({ id: "", name: "System default" });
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

  const windowLabel =
    windowKind === "weekly"
      ? msg("Weekly limit")
      : windowKind === "weeklyModel"
        ? msg("Model weekly limit")
        : windowKind === "credits"
          ? msg("Credits depleted")
          : `${agentName} limit hit`;

  const subline = ready
    ? `${agentName} can continue now`
    : hasReset
      ? [
          `Back at ${formatClock(resetMs)} (${formatCountdown(resetMs, now)})`,
          autoContinue && Number.isFinite(autoMs) && autoMs > now
            ? `Auto at ${formatClock(autoMs)}`
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : msg("Reset time unknown.");

  return (
    <div
      data-native-chat-usage-card="true"
      data-native-chat-joined-card={joined ? "true" : undefined}
      role="status"
      className={`native-chat-usage-card mx-auto w-full max-w-(--chat-content-max-width) border border-chat-composer-border bg-muted/45 px-3 py-2 text-xs text-chat-foreground ${
        joined ? "rounded-t-xl border-b-0" : "mb-2 rounded-xl"
      }`}
    >
      <div className="flex items-center gap-2">
        {ready ? (
          <CheckCircle2 className="size-4 shrink-0 text-status-success" />
        ) : (
          <AlertTriangle className="size-4 shrink-0 text-amber-500" />
        )}
        <div className="min-w-0 flex-1">
          <div className="font-medium text-chat-foreground-strong">
            {ready ? msg("{{v0}} is back", { v0: agentName }) : windowLabel}
          </div>
          <div className="truncate text-chat-foreground-faint">{subline}</div>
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
                    onClick={() => void switchAccount(acc.id)}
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
                <DropdownMenuItem onClick={onHandoff}>
                  <MessageSquarePlus className="size-3.5" />{msg("Hand off to another agent")}</DropdownMenuItem>
              )}
              {errorText && (
                <DropdownMenuItem onClick={() => setShowDetails((v) => !v)}>
                  {showDetails ? msg("Hide details") : msg("Show details")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => void copyError()}>
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copied ? msg("Copied") : msg("Copy error")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() =>
                  useRouterStore.getState().navigate({ screen: "settings", settingsSection: "chat-ui" })
                }
              >
                <Settings className="size-3.5" />{msg("Auto-continue settings…")}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {showDetails && errorText && (
        <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-chat-code-surface p-2 font-mono text-[11px] text-chat-foreground-faint">
          {errorText}
        </pre>
      )}
    </div>
  );
}
