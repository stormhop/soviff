export function isFailedTool(tool: { status?: string; exitCode?: number }) {
  return tool.status === "failed" || tool.status === "error" || (tool.exitCode !== undefined && tool.exitCode !== 0);
}

export function isTurnActivityLive(status: string, threadRunning: boolean, lastTurn: boolean, hasInProgressItem: boolean) {
  if (["completed", "failed", "stopped", "interrupted", "cancelled", "reverted"].includes(status)) return false;
  return ["running", "in_progress"].includes(status) || (threadRunning && lastTurn) || hasInProgressItem;
}
