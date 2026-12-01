import type { ProviderCapabilities } from "../../session/model/generated";

export type Provider = {
  id: string;
  name: string;
  kind: string;
  binary: string;
  args?: string[];
  loginArgs?: string[];
  model: string;
  baseURL: string;
  keyEnv: string;
  scenario?: string;
  ready: boolean;
  hasKey?: boolean;
  capabilities?: ProviderCapabilities;
};

export function isCLIProvider(p: Pick<Provider, "kind">) {
  return ["codex", "claude", "cli", "acp", "fake"].includes(p.kind);
}
