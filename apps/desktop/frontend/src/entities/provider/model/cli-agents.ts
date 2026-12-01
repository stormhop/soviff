export type AgentPreset = {
  name: string;
  binary: string;
  args: string[];
  loginArgs?: string[];
  guide: string;
};

export const cliAgents: AgentPreset[] = [
  { name: "OpenCode", binary: "opencode", args: ["acp"], loginArgs: ["auth", "login"], guide: "https://opencode.ai/docs/" },
  { name: "Kiro CLI", binary: "kiro-cli", args: ["acp"], loginArgs: ["login"], guide: "https://kiro.dev/docs/cli/acp/" },
  { name: "Grok Build", binary: "grok", args: ["agent", "stdio"], loginArgs: ["login"], guide: "https://x.ai/cli" },
  { name: "Google Antigravity", binary: "agy", args: ["acp"], loginArgs: ["acp", "--login"], guide: "https://antigravity.google/docs/getting-started" },
  { name: "Pi", binary: "pi-acp", args: [], guide: "https://github.com/svkozak/pi-acp" },
  { name: "Muse Code", binary: "muse", args: ["acp"], loginArgs: ["login"], guide: "https://dev.meta.ai/docs/muse-code" },
  { name: "fx", binary: "fx", args: ["acp"], loginArgs: ["login"], guide: "https://fx.sh" },
  { name: "Cursor", binary: "cursor-agent", args: ["acp"], loginArgs: ["login"], guide: "https://cursor.com/docs/cli/acp" },
  { name: "Gemini CLI", binary: "gemini", args: ["--acp"], guide: "https://geminicli.com" },
  { name: "GitHub Copilot", binary: "copilot", args: ["--acp"], loginArgs: ["login"], guide: "https://github.com/github/copilot-cli" },
];
