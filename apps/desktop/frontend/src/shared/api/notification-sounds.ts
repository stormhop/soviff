import { msg } from "../i18n/use-translate";
import { useQuery } from "@tanstack/react-query";
import { api } from "./client";

const sounds = [
  "System Default",
  "Silent",
  "Ding",
  "Bong",
  "Beep",
  "Clack",
  "Blop",
  "Sonar",
  "Blip",
  "Thump",
  "Two Tone",
];
export function useNotificationSoundOptions(current: string): string[][] {
  const system = useQuery({
    queryKey: ["system-notification-sounds"],
    queryFn: () => api<string[]>("notifications/system-sounds"),
  });
  return [
    ...sounds.map((x) => [x, msg(x)]),
    ...(system.data ?? []).map((x) => ["system:" + x, msg("System · ") + x]),
    ...(current.startsWith("custom:") ? [[current, "Custom audio"]] : []),
  ];
}
