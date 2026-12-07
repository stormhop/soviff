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
  path?: string;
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

export type ModeProvider = Pick<Provider, "kind"> &
  Partial<Pick<Provider, "id" | "name" | "binary">> & {
    capabilities?: Pick<NonNullable<Provider["capabilities"]>, "modes">;
  };

type ModeInfo = { name: string; icon?: IconName; desc: string };

const approvalModes: Record<ApprovalMode, ModeInfo> = {
  ask: {
    name: "Ask for approval",
    icon: "hand",
    desc: "Asks before edits or commands it isn't already allowed to make",
  },
  "accept-edits": {
    name: "Accept edits",
    icon: "filePenLine",
    desc: "Approves file edits and file commands; asks for the rest",
  },
  auto: {
    name: "Approve for me",
    icon: "shieldCheck",
    desc: "Reviews approval requests for you",
  },
  "full-access": {
    name: "Full access",
    icon: "shieldAlert",
    desc: "Never asks before edits or commands",
  },
  own: {
    name: "Agent's own settings",
    desc: "Use the permissions configured in the agent.",
  },
};

function isAntigravityModeProvider(provider?: ModeProvider | null): boolean {
  if (!provider || provider.kind !== "acp") return false;
  const binary = provider.binary?.split(/[\\/]/).pop();
  return (
    provider.id === "antigravity" ||
    binary === "agy" ||
    provider.name === "Google Antigravity" ||
    provider.name === "Antigravity"
  );
}

export function approvalModeInfo(
  mode: ApprovalMode,
  provider?: ModeProvider | null,
): ModeInfo {
  const info = approvalModes[mode];
  if (mode === "ask" && provider?.kind === "claude") {
    return {
      ...info,
      name: msg(info.name),
      desc: msg("Asks before edits and commands your settings don't allow"),
    };
  }
  if (mode === "accept-edits" && isAntigravityModeProvider(provider)) {
    return {
      ...info,
      name: msg(info.name),
      desc: msg("Approves file edits; asks for the rest"),
    };
  }
  if (mode === "full-access" && provider?.kind === "codex") {
    return {
      ...info,
      name: msg(info.name),
      desc: msg("Never asks; can edit any file and use the network"),
    };
  }
  if (mode === "own" && provider?.name) {
    const agent = provider.kind === "claude" ? "Claude Code" : provider.name;
    return {
      ...info,
      name: msg("{{agent}} settings", { agent }),
      desc: msg("Uses your {{agent}} permission settings.", { agent }),
    };
  }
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
