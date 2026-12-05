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
  baseURL: string;
  keyEnv: string;
  scenario?: string;
  ready: boolean;
  hasKey?: boolean;
  capabilities?: ProviderCapabilities;
};

export function isAntigravity(p: Provider) {
  return p.kind === "acp" && (p.id === "antigravity" || (p.binary || "").split("/").pop() === "agy" || p.name === "Google Antigravity" || p.name === "Antigravity");
}

export function agentKind(p: Provider) {
  return isAntigravity(p) ? "antigravity" : p.kind === "acp" ? p.id : p.kind;
}

export function isCLIProvider(p: Pick<Provider, "kind">) {
  return ["codex", "claude", "cli", "acp", "fake"].includes(p.kind);
}

export function providerDisplayName(name: string) {
  return name.replace(/^(Codex|Claude|Antigravity) CLI$/i, "$1").trim() || "Agent";
}

export function chatDisplayTitle(title: string, agent: string | undefined, id: string | undefined) {
  if (title && title !== "New chat" && title !== "New thread") return title;
  const name = agent || (id && id[0].toUpperCase() + id.slice(1));
  return name ? msg("{{agent}} Chat", { agent: providerDisplayName(name) }) : msg(title || "New chat");
}
