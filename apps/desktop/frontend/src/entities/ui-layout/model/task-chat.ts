import { create } from "zustand";

type TaskChat = { workspaceId: string; threadId: string; host: string };

const widthKey = "soviff.tasks.chat-width";

function initialWidth() {
  try {
    const width = Number(localStorage.getItem(widthKey));
    if (Number.isFinite(width) && width >= 350 && width <= 920) return width;
  } catch {}
  return 460;
}

export const useTaskChat = create<{ targets: Record<string, TaskChat | undefined>; width: number }>(() => ({
  targets: {},
  width: initialWidth(),
}));

export function resizeTaskChat(width: number) {
  useTaskChat.setState({ width });
  try {
    localStorage.setItem(widthKey, String(width));
  } catch {}
}

export function setTaskChat(space: string, target?: TaskChat) {
  useTaskChat.setState(({ targets }) => ({ targets: { ...targets, [space]: target } }));
}
