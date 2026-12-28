import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNotificationSoundOptions } from "../../../shared/api/notification-sounds";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { api } from "../../../shared/api/client";
import { nativeWindow } from "../../../app/platform";
import { playNotificationSound } from "../../activity/use-activity-navigation";
import { Button } from "../../../shared/ui/button";
import { SettingRow } from "./SettingRow";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsFileButton } from "./SettingsFileButton";

const toggles = [
  ["notifyApproval", "Agent needs input"],
  ["notifyDone", "Agent task complete"],
  ["notifyBell", "Terminal bell"],
  ["notifyChecks", "PR check failures"],
  ["notifyServices", "Jira, GitLab and GitHub inbox events"],
  ["suppressWhileFocused", "Suppress while focused"],
] as const;

export function NotificationPreferences() {
  const s = useSettingsStore((s) => s.settings);
  const update = useSettingsStore((s) => s.updateSettings);
  const [message, setMessage] = useState("");
  const soundOptions = useNotificationSoundOptions(s.notificationSound);
  const action = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onMutate: () => setMessage(""),
  });
  async function upload(f: File) {
    const r = await fetch("/api/fs/sound?name=" + encodeURIComponent(f.name), {
      method: "POST",
      body: f,
    });
    if (!r.ok) throw Error(await r.text());
    if (!(await update({ notificationSound: "custom:" + (await r.json()) }))) {
      throw Error(msg("Could not save notification sound"));
    }
    setMessage(msg("Sound saved"));
  }

  return (
    <>
      <SettingsGroup title={msg("Desktop notifications")}>
        <SettingRow
          name="Enable notifications"
          value={s.notificationsEnabled}
          onSave={async (v) => {
            if (v === "true" && !(await api("notifications/authorize"))) {
              throw Error(msg("Allow notifications in system settings"));
            }
            return update({ notificationsEnabled: v === "true" });
          }}
        />
        {toggles.map(([key, name]) => (
          <SettingRow
            key={key}
            name={name}
            value={s[key]}
            disabled={!s.notificationsEnabled}
            onSave={(v) => update({ [key]: v === "true" })}
          />
        ))}
      </SettingsGroup>
      <SettingsGroup title={msg("Sound")}>
        <SettingRow
          name="Notification sound"
          value={s.notificationSound}
          options={soundOptions}
          onSave={(notificationSound) => update({ notificationSound })}
        />
        <SettingRow name="Custom audio">
          <SettingsFileButton
            label={msg("Choose audio file")}
            accept=".mp3,.wav,.ogg,.m4a,.aac,.flac"
            disabled={action.isPending}
            onFile={(file) => action.mutate(() => upload(file))}
          />
        </SettingRow>
        <SettingRow
          name="Notification volume"
          value={String(s.notificationVolume)}
          disabled={
            s.notificationSound === "System Default" ||
            s.notificationSound === "Silent"
          }
          number={{ min: 0, max: 100, unit: "%" }}
          onSave={(v) => update({ notificationVolume: Number(v) })}
        />
        <SettingRow name="Send test notification">
          <Button
            variant="outline"
            size="sm"
            disabled={action.isPending}
            onClick={() =>
              action.mutate(async () => {
                await api("notifications/test");
                if (!nativeWindow) playNotificationSound();
                setMessage(msg("Test notification sent"));
              })
            }
          >
            {msg("Send test notification")}
          </Button>
          {action.error && (
            <p role="alert" className="text-sm text-destructive">
              {action.error.message}
            </p>
          )}
          {message && (
            <p role="status" className="text-xs text-muted-foreground">
              {message}
            </p>
          )}
        </SettingRow>
      </SettingsGroup>
    </>
  );
}
