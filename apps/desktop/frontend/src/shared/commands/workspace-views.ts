import type { CommandDefinition } from "./types";

const titles = {
  "delete-worktree": "Delete Worktree",
  "toggle-agent-dashboard": "Toggle Agent Dashboard",
  "toggle-workspace-board": "Toggle Workspace Board",
};
type Action = keyof typeof titles;
type Handler = Pick<CommandDefinition, "enabled" | "run">;
const handlers = new Map<Action, Handler>();
export function registerWorkspaceAction(action: Action, handler: Handler) {
  handlers.set(action, handler);
  return () => {
    if (handlers.get(action) === handler) handlers.delete(action);
  };
}
export const workspaceViewCommands: CommandDefinition[] = (
  Object.keys(titles) as Action[]
).map((id) => ({
  id,
  title: titles[id],
  group: "Actions",
  enabled: (ctx) => !ctx.dialogOpen && !!handlers.get(id)?.enabled(ctx),
  run: (ctx) => handlers.get(id)?.run(ctx),
}));
