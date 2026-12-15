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

  it("offers workspace actions without the global welcome screen", async () => {
    await act(() => loadLayout("ws-empty"));
    renderTabs("ws-empty");
    expect(screen.queryByRole("heading", { name: "Soviff" })).toBeNull();
    expect(await screen.findByPlaceholderText(search)).toBeTruthy();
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
