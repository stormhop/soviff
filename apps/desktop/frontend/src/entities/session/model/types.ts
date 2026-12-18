import type { Thread } from "./generated";

export * from "./generated";

export type TranscriptThread = Pick<
  Thread,
  "id" | "workspaceId" | "workspacePath" | "worktree" | "repo" | "model" | "teamRole"
>;
