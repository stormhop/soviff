import { useNotificationSoundOptions } from "../../../shared/api/notification-sounds";
import { useState } from "react";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { api } from "../../../shared/api/client";
import { nativeWindow } from "../../../app/platform";
import { playNotificationSound } from "../../activity/use-activity-navigation";
import { SettingRow } from "./SettingRow";
export function NotificationPreferences() {
  const s = useSettingsStore((s) => s.settings),
    update = useSettingsStore((s) => s.updateSettings),
    [message, setMessage] = useState("");
  const soundOptions = useNotificationSoundOptions(s.notificationSound);
  const toggles = [
    ["notificationsEnabled", "Enable notifications"],
    ["notifyApproval", "Agent needs input"],
    ["notifyDone", "Agent task complete"],
    ["notifyBell", "Terminal bell"],
    ["notifyChecks", "PR check failures"],
    ["suppressWhileFocused", "Suppress while focused"],
  ] as const;
  async function upload(f: File) {
    try {
      const r = await fetch(
        "/api/fs/sound?name=" + encodeURIComponent(f.name),
        { method: "POST", body: f },
      );
      if (!r.ok) throw Error(await r.text());
      await update({ notificationSound: "custom:" + (await r.json()) });
      setMessage("");
    } catch (e) {
      setMessage(String(e));
    }
  }
  return (
    <>
      {toggles.map(([key, name]) => (
        <SettingRow
          key={key}
          name={name}
          value={s[key]}
          onSave={async (v) => {
            if (
              key === "notificationsEnabled" &&
              v === "true" &&
              !(await api("notifications/authorize"))
            )
              throw Error("Allow notifications in system settings");
            return update({ [key]: v === "true" });
          }}
        />
      ))}
      <SettingRow
        name="Notification sound"
        value={s.notificationSound}
        options={soundOptions}
        onSave={(v) => update({ notificationSound: v })}
      />
      <SettingRow name="Custom audio">
        <input
          aria-label="Choose audio file"
          type="file"
          accept=".mp3,.wav,.ogg,.m4a,.aac,.flac"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
          }}
        />
      </SettingRow>
      <SettingRow
        name="Notification volume"
        value={String(s.notificationVolume)}
        onSave={(v) => {
          const n = Number(v);
          if (!Number.isInteger(n) || n < 0 || n > 100)
            throw Error("Enter a volume from 0 to 100");
          return update({ notificationVolume: n });
        }}
      />
      <SettingRow name="Send test notification">
        <button
          onClick={async () => {
            try {
              await api("notifications/test");
              if (!nativeWindow) playNotificationSound();
              setMessage("Test notification sent");
            } catch (e) {
              setMessage(String(e));
            }
          }}
        >
          Send test notification
        </button>
      </SettingRow>
      <span role="status">{message}</span>
    </>
  );
}
