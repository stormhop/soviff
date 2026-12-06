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
import { loadLayout } from "../../entities/workspace-layout/model/tabs-store";
import { WorkspaceTabs } from "./WorkspaceTabs";

const welcome = "Start a chat or open a tab in this workspace.";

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

  it("shows the welcome landing in an empty workspace", async () => {
    await act(() => loadLayout("ws-empty"));
    renderTabs("ws-empty");
    expect(await screen.findByText(welcome)).toBeTruthy();
  });

  it("does not flash the welcome landing while the default chat is being created", async () => {
    useWorkspaceStore.getState().setCreatingDefaultChat("ws-pending", true);
    await act(() => loadLayout("ws-pending"));
    renderTabs("ws-pending");
    await act(async () => {});
    expect(screen.queryByText(welcome)).toBeNull();

    act(() =>
      useWorkspaceStore.getState().setCreatingDefaultChat("ws-pending", false),
    );
    expect(await screen.findByText(welcome)).toBeTruthy();
  });
});
