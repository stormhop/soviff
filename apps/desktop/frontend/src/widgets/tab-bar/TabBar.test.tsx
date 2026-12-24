// @vitest-environment jsdom
import { DndContext } from "@dnd-kit/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab, TabGroup } from "../../entities/workspace-layout/model/layout";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { currentLanguage, setLanguagePreference } from "../../shared/i18n/language";
import { TooltipProvider } from "../../shared/ui/tooltip";
import { diffFilesQuery } from "../diff/file-section-query";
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

function renderTabBar(tabs: Tab[], action = vi.fn(), client = new QueryClient()) {
  const group: TabGroup = {
    id: "g-1",
    worktreeId: "ws-1",
    activeTabId: tabs[0]?.id ?? null,
    tabOrder: tabs.map((t) => t.id),
    recentTabIds: tabs.map((t) => t.id),
  };
  render(
    <QueryClientProvider client={client}><TooltipProvider><DndContext>
      <TabBar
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
    </DndContext></TooltipProvider></QueryClientProvider>,
  );
  return { action };
}

it("shows the filename for restored comparisons and preserves custom titles", () => {
  const tab = makeChatTab({
    contentType: "diff",
    entityId: "file:diff:unstaged::src/main.go",
    label: "main.go · diff",
  });
  renderTabBar([tab, { ...tab, id: "tab-2", entityId: "file:diff:staged::src/main.go", customLabel: "Ready" }]);
  const working = screen.getByRole("tab", { name: "main.go" });
  expect(working.textContent).toBe("main.go (diff)");
  expect(working.getAttribute("aria-description")).toBe("src/main.go · Working tree");
  expect(screen.getByRole("tab", { name: "Ready" }).getAttribute("aria-description")).toBe("src/main.go · Staged");
  expect(screen.getByRole("tab", { name: "Ready" }).textContent).toBe("Ready");
});

it("reads each comparison's own status without fetching the list for restored tabs", () => {
  const client = new QueryClient();
  for (const [scope, status] of [["diff:working", "?"], ["diff:staged", "M"]]) {
    client.setQueryData(diffFilesQuery("ws-1", scope).queryKey, [{ path: "src/main.go", status }]);
  }
  const tabs = ["working", "staged", "unstaged"].map((kind) =>
    makeChatTab({ id: kind, contentType: "diff", entityId: "file:diff:" + kind + "::src/main.go" }),
  );
  renderTabBar(tabs, vi.fn(), client);
  expect(screen.getAllByRole("tab").map((tab) => tab.querySelector(".tab-diff-status")?.textContent))
    .toEqual(["U", "M", undefined]);
  expect(client.isFetching()).toBe(0);
});

it("localizes built-in comparison titles after switching scopes and keeps custom labels", () => {
  const language = currentLanguage();
  try {
    setLanguagePreference("ru");
    const tab = makeChatTab({ contentType: "diff", entityId: "diff:unstaged", label: "Unstaged changes" });
    renderTabBar([
      tab,
      { ...tab, id: "tab-2", entityId: "diff:staged" },
      { ...tab, id: "tab-3", entityId: "diff:working", customLabel: "My review" },
    ]);
    expect(screen.getByRole("tab", { name: "Изменения вне индекса" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Изменения в индексе" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "My review" })).toBeTruthy();
  } finally {
    setLanguagePreference(language);
  }
});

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

  it("splits the pane from the pane menu", () => {
    const { action } = renderTabBar([makeChatTab()]);
    fireEvent.keyDown(screen.getByRole("button", { name: "Pane actions" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Split right" }));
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

it("scrolls the strip along one axis and stops at its edges", () => {
  renderTabBar([makeChatTab(), makeChatTab({ id: "tab-2" })]);
  const strip = screen.getByRole("tablist");
  Object.defineProperties(strip, { scrollWidth: { value: 500 }, clientWidth: { value: 200 } });
  const wheel = (deltaX: number, deltaY: number) => fireEvent.wheel(strip, { deltaX, deltaY });
  expect(wheel(40, 12)).toBe(false);
  expect(strip.scrollLeft).toBe(40);
  wheel(0, 30);
  expect(strip.scrollLeft).toBe(70);
  wheel(900, 0);
  expect(strip.scrollLeft).toBe(300);
  wheel(-900, 5);
  expect(strip.scrollLeft).toBe(0);
});
