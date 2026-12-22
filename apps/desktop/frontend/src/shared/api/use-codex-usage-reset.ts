import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { currentLanguage } from "../i18n/language";
import { msg } from "../i18n/use-translate";
import { confirmAction } from "../ui/confirm-dialog";
import { redeemCodexUsageReset, type UsageData } from "./provider-usage";

export function useCodexUsageReset(data: UsageData | undefined, now: number, report: (message: string) => void) {
  const client = useQueryClient();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const credits = data?.resetCredits;
  const count = credits?.availableCount;
  const credit = credits?.credits
    ?.filter(({ id, status, expiresAt }) => id && status === "available" && (!expiresAt || expiresAt * 1000 > now))
    .sort((a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity))[0];
  const retry = data?.resetPending === true;
  const nextExpiresAt = credits?.nextExpiresAt ?? credit?.expiresAt ?? 0;
  const available = retry || (count ?? 0) > 0;
  const label = retry ? msg("Retry reset") : msg("Reset now");
  const expiry = nextExpiresAt
    ? msg("Reset expires {{date}}.", { date: new Date(nextExpiresAt * 1000).toLocaleString(currentLanguage()) })
    : undefined;

  async function run() {
    if (!data || !available || inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    try {
      const settings = useSettingsStore.getState();
      let skip = false;
      if (!retry && !settings.settings.skipCodexResetConfirmation) {
        const account = data.accounts?.find(({ id }) => id === data.account)?.name ?? msg("System default");
        if (!(await confirmAction({
          title: msg("Reset Codex usage?"),
          description: [
            msg("Use one saved reset for the Codex account {{account}}. Codex will restore the eligible usage limits.", { account }),
            credit?.title,
            expiry,
          ].filter(Boolean).join("\n"),
          confirmLabel: msg("Use reset"),
          option: { label: msg("Don't ask again"), onConfirm: () => { skip = true; } },
        }))) return false;
      }
      const current = client.getQueryData<UsageData>(["status-usage", "codex"]);
      if (!retry && current && (
        current.account !== data.account || current.resetCredits?.availableCount !== count ||
        (current.resetCredits?.nextExpiresAt ?? 0) !== (credits?.nextExpiresAt ?? 0) ||
        credit && !current.resetCredits?.credits?.some((item) => item.id === credit.id && item.status === "available")
      )) {
        report(msg("The available Codex resets changed. Review Usage and try again."));
        return false;
      }
      const { outcome, refreshed } = await redeemCodexUsageReset(client, data.account, count ?? 0, credit?.id, retry, nextExpiresAt);
      if (skip) {
        void settings.updateSettings({ skipCodexResetConfirmation: true }).catch((error) => report(String(error)));
      }
      const messages = {
        reset: msg("Codex usage reset"),
        alreadyRedeemed: msg("Codex usage reset"),
        nothingToReset: msg("Codex has no usage limits eligible for reset"),
        noCredit: msg("No saved Codex resets are available"),
        offerChanged: msg("The available Codex resets changed. Review Usage and try again."),
      };
      useWorkspaceStore.getState().setToast(
        refreshed ? messages[outcome] : messages[outcome] + ". " + msg("Refresh usage to check the latest limits."),
      );
      return outcome === "reset" || outcome === "alreadyRedeemed";
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return { available, busy, count, nextExpiresAt, label, retry, run };
}
