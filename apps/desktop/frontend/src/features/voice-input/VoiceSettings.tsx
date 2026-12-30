import { useQuery } from "@tanstack/react-query";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { msg } from "../../shared/i18n/use-translate";
import { listMicrophones } from "./capture";

export const speechLanguages = [["app", "Same as the interface"], ["ru", "Русский"], ["en", "English"], ["uk", "Українська"]];

export function useMicrophoneOptions() {
  const saved = useSettingsStore((s) => s.settings.voiceMicrophone);
  const labels = useQuery({ queryKey: ["microphones"], queryFn: listMicrophones, staleTime: 0 }).data ?? [];
  return [["default", msg("System default")], ...[...new Set([...labels, saved])].filter((label) => label && label !== "default").map((label) => [label, label])];
}
