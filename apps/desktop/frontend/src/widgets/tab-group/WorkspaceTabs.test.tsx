// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../shared/api/client", () => ({
  api: vi.fn((method: string) =>
    Promise.resolve(method === "workspace/layout/get" ? null : []),
  ),
}));

import { TooltipProvider } from "../../shared/ui/tooltip";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { apply, loadLayout, makeTab } from "../../entities/workspace-layout/model/tabs-store";
import type { Provider } from "../../entities/provider/model/types";
import { WorkspaceTabs } from "./WorkspaceTabs";

const search = "Search agents and files";

function renderTabs(ws: string) {
  return render(
    <TooltipProvider>
      <WorkspaceTabs
        workspaceId={ws}
        path="/tmp/project"
        agents={[]}
        renderChat={() => null}
      />
    </TooltipProvider>,
  );
}

describe("WorkspaceTabs", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useWorkspaceStore.setState({ creatingDefaultChat: [] });
  });

  it("keeps history and sidebar controls on the outer corners of a nested split", async () => {
    const ws = "ws-nested";
    await act(() => loadLayout(ws));
    apply(ws, { type: "split", group: "main", direction: "horizontal", newGroup: "right" });
    apply(ws, { type: "split", group: "right", direction: "vertical", newGroup: "bottom" });
    const { container } = renderTabs(ws);
    const bars = Array.from(container.querySelectorAll<HTMLElement>(".workspace-tab-bar"));
    expect(bars).toHaveLength(3);
    expect(bars.map(bar => !!bar.querySelector(".shell-history"))).toEqual([true, false, false]);
    expect(bars.map(bar => !!bar.querySelector(".dock-toggle"))).toEqual([false, true, false]);
    expect(bars.map(bar => bar.hasAttribute("data-top"))).toEqual([true, true, false]);
    expect(bars.map(bar => bar.dataset.focused)).toEqual(["false", "false", "true"]);
    act(() => apply(ws, { type: "collapse", group: "main" }));
    expect(container.querySelector(".shell-history")?.closest("[data-tab-pane]")?.getAttribute("data-tab-pane")).toBe("right");
    expect(screen.getAllByRole("button", { name: "Go forward" })).toHaveLength(1);
  });

  it("does not mount restored chat tabs until they become visible", async () => {
    const ws = "ws-restored";
    await act(() => loadLayout(ws));
    const first = makeTab(ws, "main", "agent-session", "first", "First");
    const second = makeTab(ws, "main", "agent-session", "second", "Second");
    apply(ws, { type: "open", tab: first });
    apply(ws, { type: "open", tab: second });
    const mounted = new Set<string>();
    function Chat({ id }: { id: string }) {
      mounted.add(id);
      return <div>{id + " body"}</div>;
    }
    render(
      <TooltipProvider>
        <WorkspaceTabs workspaceId={ws} path="/tmp/project" agents={[]} renderChat={id => <Chat id={id!} />} />
      </TooltipProvider>,
    );
    await screen.findByText("second body");
    expect(mounted).toEqual(new Set(["second"]));
    act(() => apply(ws, { type: "focus", group: "main", id: first.id }));
    expect(await screen.findByText("first body")).toBeTruthy();
  });

  it("parks old chat views without removing tabs and restores them on demand", async () => {
    const ws = "ws-many";
    await act(() => loadLayout(ws));
    const tabs = Array.from({ length: 10 }, (_, i) =>
      makeTab(ws, "main", "agent-session", "session-" + i, "Chat " + i),
    );
    for (const tab of tabs) apply(ws, { type: "open", tab });
    const view = render(
      <TooltipProvider>
        <WorkspaceTabs workspaceId={ws} path="/tmp/project" agents={[]} renderChat={id => <div data-chat-thread={id}>{id}</div>} />
      </TooltipProvider>,
    );
    for (const tab of tabs) {
      act(() => apply(ws, { type: "focus", group: "main", id: tab.id }));
      expect(await screen.findByText(tab.entityId)).toBeTruthy();
    }
    expect(view.container.querySelectorAll("[data-tab-id]")).toHaveLength(10);
    expect(view.container.querySelectorAll("[data-chat-thread]").length).toBeLessThanOrEqual(4);
    expect(screen.queryByText("session-0")).toBeNull();
    act(() => apply(ws, { type: "focus", group: "main", id: tabs[0].id }));
    expect(await screen.findByText("session-0")).toBeTruthy();
  });

  it("offers workspace actions without the global welcome screen", async () => {
    await act(() => loadLayout("ws-empty"));
    renderTabs("ws-empty");
    expect(screen.queryByRole("heading", { name: "Soviff" })).toBeNull();
    expect(await screen.findByPlaceholderText(search)).toBeTruthy();
  });

  it("shows the agent of a new chat only as a choice between agents", async () => {
    await act(() => loadLayout("ws-agents"));
    const agents = [{ id: "codex", name: "Codex", kind: "codex" }, { id: "agy", name: "Antigravity", kind: "acp" }] as unknown as Provider[];
    const tabs = (list: Provider[]) => (
      <TooltipProvider><WorkspaceTabs workspaceId="ws-agents" path="/tmp/project" agents={list} renderChat={() => null} /></TooltipProvider>
    );
    const view = render(tabs(agents.slice(0, 1)));
    await screen.findByText("New chat");
    expect(screen.queryByRole("button", { name: /Choose chat agent/ })).toBeNull();
    view.rerender(tabs(agents));
    expect(await screen.findByRole("button", { name: /Choose chat agent/ })).toBeTruthy();
  });

  it("does not flash workspace actions while the default chat is being created", async () => {
    useWorkspaceStore.getState().setCreatingDefaultChat("ws-pending", true);
    await act(() => loadLayout("ws-pending"));
    renderTabs("ws-pending");
    await act(async () => {});
    expect(screen.queryByPlaceholderText(search)).toBeNull();

    act(() =>
      useWorkspaceStore.getState().setCreatingDefaultChat("ws-pending", false),
    );
    expect(await screen.findByPlaceholderText(search)).toBeTruthy();
  });
});
