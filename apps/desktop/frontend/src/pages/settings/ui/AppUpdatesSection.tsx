import { lazy, Suspense } from "react";
import { Button } from "../../../shared/ui/button";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { cleanReleaseNotes } from "../../../features/app-update/release-notes";
import {
  isBetaVersion,
  isDevVersion,
  useAppUpdateStore,
} from "../../../features/app-update/update-store";
import { setWhatsNewOpen } from "../../../features/app-update/whats-new";
import type { UpdateMode } from "../../../features/app-update/update-mode";
import { SettingRow } from "./SettingRow";
import { SettingsGroup } from "./SettingsGroup";

const ReleaseNotes = lazy(() => import("../../../features/app-update/ReleaseNotes"));

export function AppUpdatesSection() {
  const appInfo = useAppUpdateStore((s) => s.appInfo);
  const mode = useAppUpdateStore((s) => s.mode);
  const state = useAppUpdateStore((s) => s.state);
  const info = useAppUpdateStore((s) => s.info);
  const error = useAppUpdateStore((s) => s.error);
  const setMode = useAppUpdateStore((s) => s.setMode);
  const checkForUpdate = useAppUpdateStore((s) => s.checkForUpdate);
  const installUpdate = useAppUpdateStore((s) => s.installUpdate);
  const restartForUpdate = useAppUpdateStore((s) => s.restartForUpdate);
  const openManualDownload = useAppUpdateStore((s) => s.openManualDownload);

  const version = appInfo?.version || "dev";
  const devBuild = isDevVersion(version);
  const installed = isBetaVersion(version) ? version + " Beta" : version;
  const manualInstall = Boolean(info?.manualInstallUrl);
  const language = useLanguage();
  const notes = cleanReleaseNotes(info?.localizedNotes?.[language] || info?.releaseNotes || "");

  let statusDetail = devBuild
    ? msg("Development build — automatic updates are disabled")
    : msg("Current version: v{{v0}}", { v0: installed });

  if (!devBuild) {
    if (state === "checking") {
      statusDetail = msg("Checking for updates…");
    } else if (state === "up-to-date") {
      statusDetail = msg("Soviff v{{v0}} is up to date", { v0: installed });
    } else if (state === "available" && info) {
      statusDetail = msg("Soviff v{{v0}} is available (installed v{{v1}})", {
        v0: info.version,
        v1: installed,
      });
    } else if (state === "installing" && info) {
      statusDetail = msg("Downloading and installing Soviff v{{v0}}…", {
        v0: info.version,
      });
    } else if (state === "ready" && info) {
      statusDetail = msg("Soviff v{{v0}} is ready — restart to apply", {
        v0: info.version,
      });
    }
  }

  return (
    <>
    <SettingsGroup id="updates" title={msg("Version")}>
      <SettingRow
        name="App updates"
        detail={statusDetail}
      >
        {state === "ready" ? (
          <Button size="sm" variant="default" onClick={() => void restartForUpdate()}>
            {msg("Restart")}
          </Button>
        ) : state === "available" && info ? (
          manualInstall ? (
            <Button
              size="sm"
              variant="default"
              onClick={() => void openManualDownload(info.manualInstallUrl)}
            >
              {msg("Download update")}
            </Button>
          ) : (
            <Button size="sm" variant="default" onClick={() => void installUpdate()}>
              {msg("Install update")}
            </Button>
          )
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={devBuild || state === "checking" || state === "installing"}
            onClick={() => void checkForUpdate(false)}
          >
            {state === "checking"
              ? msg("Checking…")
              : state === "installing"
                ? msg("Installing…")
                : msg("Check for updates")}
          </Button>
        )}
      </SettingRow>
      <SettingRow
        name="Update mode"
        detail={msg("Choose how Soviff handles new releases.")}
        value={mode}
        segmented
        options={[
          ["manual", msg("Manual")],
          ["notify", msg("Notify")],
          ["install", msg("Auto-install")],
        ]}
        onSave={async (v) => {
          setMode(v as UpdateMode);
        }}
      />
      <SettingRow name="What's new" detail={msg("Changes in the installed version.")}>
        <Button size="sm" variant="outline" onClick={() => setWhatsNewOpen(true)}>
          {msg("Open")}
        </Button>
      </SettingRow>
      {error && state === "error" && (
        <p role="alert" className="py-3 text-xs text-destructive">
          {error}
        </p>
      )}
    </SettingsGroup>
    {notes && info && (state === "available" || state === "installing" || state === "ready") && (
      <SettingsGroup id="release-notes" title={msg("What's new in Soviff {{version}}", { version: info.version })}>
        <div className="py-3">
          <Suspense fallback={null}><ReleaseNotes content={notes} /></Suspense>
        </div>
      </SettingsGroup>
    )}
    </>
  );
}
