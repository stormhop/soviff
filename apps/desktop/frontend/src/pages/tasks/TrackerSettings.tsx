import { SettingRow } from "../settings/ui/SettingRow";
import { saveReviewPreferences, useReviewPreferences } from "./preferences";

export function ReviewSettings() {
  const prefs = useReviewPreferences();
  return (
    <>
      {(
        [
          ["draft", "Draft by default"],
          ["open", "Open review after creation"],
          ["template", "Use pull request template"],
        ] as const
      ).map(([key, name]) => (
        <SettingRow
          key={key}
          name={name}
          value={prefs[key]}
          onSave={(v) => saveReviewPreferences({ [key]: v === "true" })}
        />
      ))}
      <SettingRow
        name="Jira key casing"
        value={prefs.jiraCasing}
        options={[
          ["uppercase", "Uppercase"],
          ["lowercase", "Lowercase"],
        ]}
        onSave={(jiraCasing) => saveReviewPreferences({ jiraCasing })}
      />
    </>
  );
}
