import { describe, it, expect } from "vitest";
import {
  chatForSelection,
  transition,
  restoreTerminalLabels,
  emptyLayout,
  type Tab,
  type WorkspaceLayout,
} from "./layout";
function open(layout: WorkspaceLayout, id: string, preview = false) {
  const tab: Tab = {
    id,
    entityId: id,
    groupId: layout.activeGroupId,
    worktreeId: "ws",
    contentType: "editor",
    label: id,
    createdAt: 0,
    sortOrder: 0,
    customLabel: null,
    color: null,
    isPreview: preview,
  };
  return transition(layout, { type: "open", tab });
}
describe("workspace layout", () => {
  it("keeps a selection in the originating thread even when another pane is focused", () => {
    let layout = open(open(emptyLayout("ws"), "chat:a"), "chat:b");
    for (const tab of layout.tabs) {
      tab.contentType = "agent-session";
      tab.entityId = tab.id.slice(5);
    }
    layout = transition(layout, { type: "split", group: "main", newGroup: "right", direction: "horizontal", id: "chat:b" });
    expect(chatForSelection(layout, "main", "a")?.id).toBe("chat:a");
    expect(chatForSelection(layout, "right", "a")).toBeUndefined();
    expect(chatForSelection(layout, "main", "closed")).toBeUndefined();
    layout = transition(layout, { type: "close", ids: ["chat:a"] });
    expect(chatForSelection(layout, "main", "a")).toBeUndefined();
  });

  it("uses the active chat before history and the most recent chat for a terminal selection", () => {
    let layout = open(open(emptyLayout("ws"), "a"), "b");
    for (const tab of layout.tabs) tab.contentType = "agent-session";
    layout.groups[0].recentTabIds = ["a"];
    expect(chatForSelection(layout)?.id).toBe("b");
    layout = transition(layout, { type: "focus", group: "main", id: "b" });
    layout = open(layout, "terminal");
    layout.tabs[2].contentType = "terminal";
    expect(chatForSelection(layout, "main")?.id).toBe("b");
    expect(layout.groups[0].recentTabIds).toEqual(["a", "b", "terminal"]);
    layout = transition(layout, { type: "focus", group: "main", id: "a" });
    layout = transition(layout, { type: "focus", group: "main", id: "terminal" });
    expect(chatForSelection(layout, "main")?.id).toBe("a");
    expect(chatForSelection(emptyLayout("ws"))).toBeUndefined();
  });

  it("returns a closed session to its original position without displacing pinned tabs", () => {
    let layout = open(open(open(emptyLayout("ws"), "a"), "b"), "c");
    const session = { ...layout.tabs[1], contentType: "agent-session" as const, customLabel: "Review" };
    const closed = transition(layout, { type: "close", ids: ["b"] });
    layout = transition(closed, { type: "open", tab: session, restorePosition: true });
    expect(layout.groups[0].tabOrder).toEqual(["a", "b", "c"]);
    expect(layout.groups[0].activeTabId).toBe("b");
    expect(layout.tabs.find((t) => t.id === "b")).toMatchObject({ customLabel: "Review", sortOrder: 1 });
    const pinned = transition(closed, { type: "patch", id: "c", patch: { isPinned: true } });
    const next = transition(pinned, { type: "open", tab: session, restorePosition: true });
    expect(next.groups[0].tabOrder).toEqual(["c", "b", "a"]);
    expect(open(next, "new").groups[0].tabOrder).toEqual(["c", "b", "a", "new"]);
  });

  it("restores idle terminal titles and reuses a free number without renaming other tabs", () => {
    const layout = open(emptyLayout("ws"), "old");
    const tab = { ...layout.tabs[0], contentType: "terminal" as const, label: "Terminal", generatedLabel: "sh" };
    layout.tabs = [tab];
    restoreTerminalLabels(layout);
    expect(tab).toMatchObject({ label: "Terminal 1", generatedLabel: null });
    let next = transition(layout, { type: "open", tab: { ...tab, id: "new", label: "Terminal" } });
    next = transition(next, { type: "patch", id: "new", patch: { generatedLabel: "make test", customLabel: "Build" } });
    expect(next.tabs[1]).toMatchObject({ label: "Terminal 2", generatedLabel: "make test" });
    next = transition(next, { type: "patch", id: "new", patch: { generatedLabel: "/bin/zsh" } });
    expect(next.tabs[1]).toMatchObject({ label: "Terminal 2", customLabel: "Build", generatedLabel: null });
    next = transition(next, { type: "close", ids: ["old"] });
    next = transition(next, { type: "open", tab: { ...tab, id: "third", label: "Terminal" } });
    expect(next.tabs.map(t => t.label)).toEqual(["Terminal 2", "Terminal 1"]);
  });
  it("attaches the setup terminal without replacing the selected chat or its recent history", () => {
    const initial = open(emptyLayout("ws"), "chat");
    const terminal = { ...initial.tabs[0], contentType: "terminal" as const, id: "setup", entityId: "setup" };
    const next = transition(initial, { type: "open", tab: terminal, background: true });
    expect(next.groups[0].tabOrder).toEqual(["chat", "setup"]);
    expect(next.groups[0].activeTabId).toBe("chat");
    expect(next.groups[0].recentTabIds).toEqual(initial.groups[0].recentTabIds);
    expect(transition(next, { type: "open", tab: terminal, background: true })).toEqual(next);
  });
  it("promotes a preview, replaces subsequent previews and preserves pins", () => {
    let l = open(emptyLayout("ws"), "a", true);
    l = transition(l, { type: "patch", id: "a", patch: { isPinned: true } });
    l = open(open(l, "b", true), "c", true);
    expect(l.groups[0].tabOrder).toEqual(["a", "c"]);
    expect(l.tabs[0].isPreview).toBe(false);
  });
  it("moves and reorders tabs, collapses empty splits and restores MRU", () => {
    let l = open(open(open(emptyLayout("ws"), "a"), "b"), "c");
    l = transition(l, { type: "focus", group: "main", id: "a" });
    l = transition(l, { type: "close", ids: ["a"] });
    expect(l.groups[0].activeTabId).toBe("c");
    l = transition(l, { type: "move", id: "c", group: "main", before: "b" });
    expect(l.groups[0].tabOrder).toEqual(["c", "b"]);
    l = transition(l, {
      type: "split",
      direction: "vertical",
      newGroup: "second",
      group: "main",
      id: "c",
    });
    l = transition(l, { type: "resize", path: "", ratio: 0.99 });
    expect(l.root).toMatchObject({ type: "split", ratio: 0.85 });
    l = transition(l, { type: "move", id: "c", group: "main" });
    expect(l.root).toEqual({ type: "leaf", groupId: "main" });
    l = transition(l, { type: "close", ids: ["b", "c"] });
    expect(l.groups).toHaveLength(1);
    expect(l.groups[0].activeTabId).toBeNull();
  });
  it("keeps a landing pane when splitting a lone tab and caps nested splits at six", () => {
    let l = open(emptyLayout("ws"), "a");
    for (let i = 0; i < 8; i++)
      l = transition(l, {
        type: "split",
        group: l.activeGroupId,
        newGroup: "g" + i,
        direction: "horizontal",
        id: "a",
      });
    expect(l.groups).toHaveLength(6);
    expect(l.groups[0].tabOrder).toEqual([]);
    expect(l.tabs).toHaveLength(1);
  });
});

it("collapsing a pane preserves its tabs in visual order", () => {
  let l = open(open(emptyLayout("ws"), "a"), "b");
  l = transition(l, {
    type: "split",
    direction: "horizontal",
    newGroup: "second",
    group: "main",
    id: "a",
  });
  l = open(l, "c");
  const next = transition(l, { type: "collapse", group: "second" });
  expect(next.groups[0].tabOrder).toEqual(["b", "a", "c"]);
  expect(l.groups).toHaveLength(2);
  expect(next.tabs.every((t) => t.groupId === "main")).toBe(true);
});

it("focuses a tab without copying other panes or reordering the strip", () => {
  const layout = open(open(emptyLayout("ws"), "a"), "b");
  const next = transition(layout, { type: "focus", group: "main", id: "a", time: 123 });
  expect(next.tabs[0]).toMatchObject({ id: "a", lastFocusedAt: 123 });
  expect(next.tabs[1]).toBe(layout.tabs[1]);
  expect(next.groups[0].tabOrder).toBe(layout.groups[0].tabOrder);
  expect(next.root).toBe(layout.root);
  expect(layout.groups[0].activeTabId).toBe("b");
  expect(next.groups[0].recentTabIds).toEqual(["b", "a"]);
  expect(transition(next, { type: "focus", group: "main", id: "a" })).toBe(next);
  expect(transition(next, { type: "focus", group: "main", id: "b" }).tabs).toBe(next.tabs);
});
