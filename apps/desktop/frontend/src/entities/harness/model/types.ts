import { msg } from "../../../shared/i18n/use-translate";
import type { IconName } from "../../../shared/ui/Icon";
import type { Provider } from "../../provider/model/types";

export type EffortLevel = 0 | 1 | 2 | 3 | 4;

export type ApprovalMode =
  "ask" | "accept-edits" | "auto" | "full-access" | "own";

export type AttachmentChip = {
  id: string;
  kind: "file" | "folder" | "diff" | "comments" | "browser_element" | "image";
  icon: IconName;
  label: string;
  previewUrl?: string;
  mimeType?: string;
};

export type QueuedPrompt = {
  id: string;
  text: string;
  state?: string;
  returnError?: string;
  fromOrchestration?: boolean;
};

const SHORT_EFFORTS: Record<string, string> = {
  minimal: "Min",
  medium: "Med",
  xhigh: "XHigh",
};

export function effortLabel(value: string) {
  if (value === "xhigh") return msg("Extra high");
  if (value === "none" || value === "off") return msg("Off");
  return msg(value.charAt(0).toUpperCase() + value.slice(1));
}

export function shortEffortLabel(value: string) {
  const short = SHORT_EFFORTS[value];
  return short ? msg(short) : effortLabel(value);
}

type ModeProvider = Pick<Provider, "kind"> & {
  capabilities?: Pick<NonNullable<Provider["capabilities"]>, "modes">;
};

type ModeInfo = { name: string; icon?: IconName; desc: string };

const approvalModes: Record<ApprovalMode, ModeInfo> = {
  ask: {
    name: "Ask",
    icon: "hand",
    desc: "Review permission requests in this conversation.",
  },
  "accept-edits": {
    name: "Accept edits",
    icon: "filePenLine",
    desc: "Allow file edits automatically.",
  },
  auto: {
    name: "Auto",
    icon: "shieldCheck",
    desc: "Let the agent review permission requests.",
  },
  "full-access": {
    name: "Full access",
    icon: "shieldAlert",
    desc: "Run with your account’s access.",
  },
  own: {
    name: "Agent's own settings",
    desc: "Use the permissions configured in the agent.",
  },
};

export function approvalModeInfo(
  mode: ApprovalMode,
  _provider?: ModeProvider | null,
): ModeInfo {
  const info = approvalModes[mode];
  return { ...info, name: msg(info.name), desc: msg(info.desc) };
}

export function availableModes(provider?: ModeProvider | null): ApprovalMode[] {
  const values = Object.keys(approvalModes) as ApprovalMode[];
  const modes = provider?.capabilities?.modes;
  if (modes?.length) return values.filter((mode) => modes.includes(mode));
  if (provider?.kind === "codex")
    return values.filter((mode) => mode !== "accept-edits");
  if (provider?.kind === "claude")
    return values.filter((mode) => mode !== "auto");
  if (provider && provider.kind !== "fake") return ["ask", "auto"];
  return values;
}

export function normalizeMode(
  mode: string,
  provider?: ModeProvider | null,
): ApprovalMode {
  const allowed = availableModes(provider);
  const choice = mode === "full" || !mode ? "full-access" : mode;
  return (
    allowed.find((value) => value === choice) ||
    allowed.find((value) => value === "ask") ||
    allowed[0] ||
    "own"
  );
}

export const SLASH_COMMANDS: Array<{ cmd: string; desc: string }> = [
  { cmd: "/hunklo-orchestration", desc: "Coordinate worker chats" },
  { cmd: "/review", desc: "Review current git changes" },
  { cmd: "/test", desc: "Run project tests and report failures" },
  { cmd: "/commit-msg", desc: "Draft a commit message from current changes" },
];
