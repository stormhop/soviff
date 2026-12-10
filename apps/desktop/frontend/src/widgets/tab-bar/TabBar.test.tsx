// @vitest-environment jsdom
import { DndContext } from "@dnd-kit/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab, TabGroup } from "../../entities/workspace-layout/model/layout";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { TabBar } from "./TabBar";

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = vi.fn();
  useThreadsStore.setState({
    threadsById: {
      "th-1": {
        id: "th-1",
        repo: "/repo",
        title: "Plan release",
        provider: "codex",
        status: "idle",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      } as never,
    },
  });
});

afterEach(() => {
  cleanup();
  useThreadsStore.setState({ threadsById: {} });
});

function makeChatTab(overrides: Partial<Tab> = {}): Tab {
  return {
    id: "tab-1",
    worktreeId: "ws-1",
    groupId: "g-1",
    entityId: "th-1",
    contentType: "agent-session",
    label: "Plan release",
    customLabel: null,
    generatedLabel: null,
    color: null,
    isPinned: false,
    isPreview: false,
    sortOrder: 0,
    createdAt: 0,
    agentSessionAgent: "codex",
    ...overrides,
  };
}

function renderTabBar(tabs: Tab[], action = vi.fn()) {
  const group: TabGroup = {
    id: "g-1",
    worktreeId: "ws-1",
    activeTabId: tabs[0]?.id ?? null,
    tabOrder: tabs.map((t) => t.id),
    recentTabIds: tabs.map((t) => t.id),
  };
  render(
    <DndContext>
      <TabBar
        topLeft={false}
        topRight={false}
        group={group}
        groups={[group]}
        tabs={tabs}
        agents={[{ id: "codex", name: "Codex" }]}
        focused
        createMenu={null}
        showCreate={false}
        onCreate={vi.fn()}
        action={action}
        canSplit
        canClosePane={false}
      />
    </DndContext>,
  );
  return { action };
}

describe("TabBar inline rename", () => {
  it("starts inline rename on double-click, keeps leading icon, hides close button, and commits on Enter", () => {
    const tab = makeChatTab();
    const { action } = renderTabBar([tab]);
    const tabButton = screen.getByRole("tab", { name: "Plan release" });

    fireEvent.doubleClick(tabButton);

    const input = screen.getByRole("textbox", { name: "Rename tab Plan release" }) as HTMLInputElement;
    expect(input.value).toBe("Plan release");
    expect(screen.queryByRole("button", { name: "Close Plan release" })).toBeNull();

    fireEvent.change(input, { target: { value: "Ship v2" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);

    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith("rename", tab, "Ship v2");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("cancels inline rename on Escape without committing", () => {
    const tab = makeChatTab();
    const { action } = renderTabBar([tab]);

    fireEvent.doubleClick(screen.getByRole("tab", { name: "Plan release" }));
    const input = screen.getByRole("textbox", { name: "Rename tab Plan release" });
    fireEvent.change(input, { target: { value: "Changed" } });
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.blur(input);

    expect(action).not.toHaveBeenCalledWith("rename", expect.anything(), expect.anything());
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("does not emit rename on blur when title is unchanged", () => {
    const tab = makeChatTab();
    const { action } = renderTabBar([tab]);

    fireEvent.doubleClick(screen.getByRole("tab", { name: "Plan release" }));
    const input = screen.getByRole("textbox", { name: "Rename tab Plan release" });
    fireEvent.blur(input);

    expect(action).not.toHaveBeenCalled();
  });

  it("commits on blur when title changed", () => {
    const tab = makeChatTab();
    const { action } = renderTabBar([tab]);

    fireEvent.doubleClick(screen.getByRole("tab", { name: "Plan release" }));
    const input = screen.getByRole("textbox", { name: "Rename tab Plan release" });
    fireEvent.change(input, { target: { value: "Updated chat" } });
    fireEvent.blur(input);

    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith("rename", tab, "Updated chat");
  });

  it("splits the pane from the tab bar", () => {
    const { action } = renderTabBar([makeChatTab()]);
    fireEvent.click(screen.getByRole("button", { name: "Split right" }));
    expect(action).toHaveBeenCalledWith("new-split");
  });

  it("promotes preview tabs on double-click instead of renaming", () => {
    const previewTab = makeChatTab({
      id: "tab-file",
      entityId: "README.md",
      contentType: "editor",
      label: "README.md",
      isPreview: true,
    });
    const { action } = renderTabBar([previewTab]);

    fireEvent.doubleClick(screen.getByRole("tab", { name: "README.md" }));

    expect(action).toHaveBeenCalledWith("promote", previewTab);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
