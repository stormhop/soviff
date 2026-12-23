// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Project } from "../../../entities/workspace/model/generated-workspace";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { hideFoundWorktrees } from "../../../shared/api/workspaces";
import { showWorktrees } from "../model/worktree-visibility";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { FoundWorktrees } from "./FoundWorktrees";

vi.mock("../../../shared/api/workspaces", () => ({
  hideFoundWorktrees: vi.fn(async () => []),
}));
vi.mock("../model/worktree-visibility", () => ({
  showWorktrees: vi.fn(async (_: string, paths: string[]) => paths.map((path) => ({ id: "id:" + path }))),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const worktrees = [{ path: "/w/one", branch: "feature/one" }, { path: "/w/two" }];

function view(expanded = true) {
  const open = vi.fn(), toggle = vi.fn();
  render(
    <TooltipProvider>
      <FoundWorktrees project={{ id: "p", displayName: "Atlas" } as Project} worktrees={worktrees} expanded={expanded} toggle={toggle} open={open} />
    </TooltipProvider>,
  );
  return { open, toggle };
}

it("opens a single worktree and adds the whole list without opening it", async () => {
  const { open } = view();
  fireEvent.click(screen.getByRole("button", { name: "Show and open one" }));
  await waitFor(() => expect(open).toHaveBeenCalledWith("id:/w/one"));
  fireEvent.click(screen.getByRole("button", { name: "Show all" }));
  await waitFor(() => expect(showWorktrees).toHaveBeenLastCalledWith("p", ["/w/one", "/w/two"]));
  await waitFor(() => expect(useWorkspaceStore.getState().toast).toContain("Worktrees added"));
  expect(open).toHaveBeenCalledTimes(1);
});

it("keeps worktrees hidden from the collapsed line and reports a failure", async () => {
  const { toggle } = view(false);
  expect(screen.queryByText("/w")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "2 found worktrees hidden" }));
  expect(toggle).toHaveBeenCalled();
  vi.mocked(hideFoundWorktrees).mockRejectedValueOnce(new Error("Offline"));
  fireEvent.click(screen.getByRole("button", { name: "Keep found worktrees hidden" }));
  await waitFor(() => expect(useWorkspaceStore.getState().toast).toBe("Offline"));
});
