import { useEffect } from "react";
import { CheckCircle2, Download, X } from "lucide-react";
import { Button } from "../../shared/ui/button";
import { msg } from "../../shared/i18n/use-translate";
import { useRouterStore } from "../../shared/router/hash-router";
import { useAppUpdateStore } from "./update-store";
import "./update-banner.css";

export function useAppUpdateInit() {
  useEffect(() => useAppUpdateStore.getState().init(), []);
}

export function UpdateBanner() {
  const info = useAppUpdateStore((s) => s.info);
  const state = useAppUpdateStore((s) => s.state);
  const dismissed = useAppUpdateStore((s) => s.dismissed);
  const inSettings = useRouterStore((s) => s.route.screen === "settings" && s.route.settingsSection === "general");
  const dismissBanner = useAppUpdateStore((s) => s.dismissBanner);
  const restartForUpdate = useAppUpdateStore((s) => s.restartForUpdate);
  const openManualDownload = useAppUpdateStore((s) => s.openManualDownload);

  if (dismissed || !info || inSettings) return null;
  if (state !== "available" && state !== "installing" && state !== "ready") {
    return null;
  }

  const ready = state === "ready";
  const installing = state === "installing";
  const manualInstall = Boolean(info.manualInstallUrl) && !ready;

  const statusLabel = installing
    ? msg("is installing")
    : ready
      ? msg("is ready — restart to apply")
      : msg("is available");

  const actionLabel = installing
    ? msg("Installing…")
    : ready
      ? msg("Restart")
      : manualInstall
        ? msg("Download")
        : msg("Learn more");

  function handleAction() {
    if (ready) {
      void restartForUpdate();
      return;
    }
    if (manualInstall) {
      void openManualDownload(info?.manualInstallUrl);
      return;
    }
    useRouterStore.getState().navigate({ screen: "settings", settingsSection: "general", target: "updates" });
  }

  return (
    <div className="app-update-banner" role="status" aria-live="polite">
      {ready ? (
        <CheckCircle2
          className="app-update-banner-icon size-3.5"
          data-ready="true"
          aria-hidden="true"
        />
      ) : (
        <Download className="app-update-banner-icon size-3.5" aria-hidden="true" />
      )}
      <span className="app-update-banner-text">
        Soviff <strong>{info.version}</strong> {statusLabel}
      </span>
      <Button
        size="xs"
        variant="default"
        disabled={installing}
        onClick={handleAction}
      >
        {actionLabel}
      </Button>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={msg("Dismiss")}
        onClick={dismissBanner}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}
