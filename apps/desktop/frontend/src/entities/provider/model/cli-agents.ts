export type AgentPreset = {
  name: string;
  binary: string;
  args: string[];
  loginArgs?: string[];
  guide: string;
};

export const cliAgents: AgentPreset[] = [
  { name: "Antigravity", binary: "agy", args: ["acp"], loginArgs: ["acp", "--login"], guide: "https://antigravity.google/docs/getting-started?tab=cli" },
];
