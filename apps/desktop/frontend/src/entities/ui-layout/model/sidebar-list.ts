import { create } from "zustand";

export type SidebarList = "tasks" | "projects" | "chats";

const key = "sidebar.lists";

function saved(): Record<string, SidebarList> {
  try {
    const lists = JSON.parse(localStorage.getItem(key) ?? "{}");
    return lists && typeof lists === "object" ? lists : {};
  } catch {
    return {};
  }
}

const useLists = create<{ lists: Record<string, SidebarList> }>(() => ({ lists: saved() }));

export const useSidebarList = (spaceId = "") => useLists((state) => state.lists[spaceId] ?? "projects");

export function selectSidebarList(spaceId = "", list: SidebarList) {
  const lists = { ...useLists.getState().lists, [spaceId]: list };
  useLists.setState({ lists });
  try {
    localStorage.setItem(key, JSON.stringify(lists));
  } catch {}
}
