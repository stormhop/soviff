import type { IconName } from "../../../shared/ui/Icon";
import type { Provider } from "../../provider/model/types";

export type EffortLevel = 0 | 1 | 2 | 3 | 4;

export type ApprovalMode = "plan" | "ask" | "auto" | "full";

export type HarnessDefaults = {
  effort: EffortLevel;
  mode: ApprovalMode;
  worktree: boolean;
  compact: number;
  pin: boolean;
  retry: boolean;
  loop: number;
  checkpoints: boolean;
};

export type AttachmentChip = {
  id: string;
  kind: "file" | "diff" | "comments" | "image";
  icon: IconName;
  label: string;
};

export type QueuedPrompt = {
  id: string;
  text: string;
};

export const effortDescriptions: Record<string, string> = {
  none: "No extended thinking.",
  low: "Quick reasoning for small, local edits.",
  medium: "Balanced default for everyday tasks.",
  high: "Deeper planning for multi-file changes.",
};

export function effortLabel(value: string) {
  if (value === "xhigh") return "Extra high";
  if (value === "none") return "Off";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

type ModeProvider = Pick<Provider, "kind"> & {
  capabilities?: Pick<NonNullable<Provider["capabilities"]>, "modes">;
};

type ModeInfo = { name: string; icon: IconName; desc: string };

const approvalModes: Record<ApprovalMode, ModeInfo> = {
  plan: { name: "Plan", icon: "listChecks", desc: "Inspect the project and propose a plan." },
  ask: { name: "Ask", icon: "hand", desc: "Review tool permission requests in this conversation." },
  auto: { name: "Auto-edit", icon: "pencil", desc: "Let the agent edit files in this project." },
  full: { name: "Full access", icon: "zap", desc: "Run commands with your account’s access, including outside this project." },
};

const codexDefault: ModeInfo = {
  name: "Default",
  icon: "shield",
  desc: "Edit project files and run commands. Ask for extra access to do things like switch Git branches.",
};

export function approvalModeInfo(mode: ApprovalMode, provider?: ModeProvider | null): ModeInfo {
  if (provider?.kind === "acp") {
    return { name: "Agent permissions", icon: "hand", desc: "The CLI applies its permission settings and sends approval requests here." };
  }
  if (provider?.kind === "codex") {
    if (mode === "auto" || mode === "ask") return codexDefault;
    if (mode === "plan") return { name: "Read-only", icon: "listChecks", desc: "Inspect files and Git history. Project files and branches stay unchanged." };
  }
  return approvalModes[mode];
}

export function availableModes(provider?: ModeProvider | null): ApprovalMode[] {
  const capModes = provider?.capabilities?.modes;
  if (provider?.kind === "codex") {
    const standard = capModes?.includes("ask") ? "ask" : "auto";
    const modes: ApprovalMode[] = [standard, "plan", "full"];
    return capModes?.length ? modes.filter((mode) => capModes.includes(mode)) : modes;
  }
  if (capModes?.length) {
    const valid = capModes.filter(
      (m): m is ApprovalMode => m === "plan" || m === "ask" || m === "auto" || m === "full",
    );
    if (valid.length > 0) return valid;
  }
  if (provider && provider.kind !== "claude" && provider.kind !== "fake") {
    return ["plan", "ask", "auto"];
  }
  return ["plan", "auto", "full"];
}

export function normalizeMode(mode: string, provider?: ModeProvider | null): ApprovalMode {
  const allowed = availableModes(provider);
  if (provider?.kind === "codex" && (mode === "auto" || mode === "ask")) {
    return allowed.find((value) => value === "auto" || value === "ask") ?? "plan";
  }
  return allowed.find((value) => value === mode) || allowed[0] || "plan";
}

export const SLASH_COMMANDS: Array<{ cmd: string; desc: string }> = [
  { cmd: "/review", desc: "Review current git changes" },
  { cmd: "/test", desc: "Run project tests and report failures" },
  { cmd: "/commit-msg", desc: "Draft a commit message from current changes" },
];

export const DEFAULT_HARNESS: HarnessDefaults = {
  effort: 2,
  mode: "auto",
  worktree: true,
  compact: 80,
  pin: true,
  retry: true,
  loop: 3,
  checkpoints: true,
};

export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${String(rem).padStart(2, "0")}s` : `${rem}s`;
}
