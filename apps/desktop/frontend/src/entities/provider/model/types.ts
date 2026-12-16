import { msg } from "../../../shared/i18n/use-translate";
import type { ProviderCapabilities } from "../../session/model/generated";

export type Provider = {
  id: string;
  name: string;
  kind: string;
  binary: string;
  args?: string[];
  env?: Record<string,string>;
  effort?: string;
  importDir?: string;
  extraArgs?: string[] | null;
  loginArgs?: string[];
  model: string;
  scenario?: string;
  ready: boolean;
  capabilities?: ProviderCapabilities;
};

export function isAntigravity(p: Provider) {
  return p.kind === "acp" && (p.id === "antigravity" || /(^|[\\/])agy(?:\.exe|\.cmd)?$/i.test(p.binary || "") || p.name === "Google Antigravity" || p.name === "Antigravity");
}

export function agentKind(p: Provider) {
  return isAntigravity(p) ? "antigravity" : p.kind === "acp" ? p.id : p.kind;
}

export function providerDisplayName(name: string) {
  return name.replace(/^(Codex|Claude|Antigravity) CLI$/i, "$1").trim() || "Agent";
}

export function chatDisplayTitle(title: string) {
  return title && title !== "New thread" && title !== "New chat" ? title : msg("New chat");
}
