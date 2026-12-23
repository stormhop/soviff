// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import messages from "../../shared/i18n/ru.json";
import { CleanupDialogs } from "./CleanupDialog";
import { closeCleanup, openCleanup } from "./cleanup";

const apiMock = vi.fn();

vi.mock("../../shared/api/client", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

function showRows(rows: unknown[]) {
  apiMock.mockImplementation((route: string) =>
    Promise.resolve(route === "workspace/cleanup/list" ? { rows, token: "t" } : true),
  );
  openCleanup();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CleanupDialogs />
    </QueryClientProvider>,
  );
}

const detached = {
  workspace: { id: "w-1", displayName: "cicd", lastActivityAt: "2026-12-23T12:00:00Z" },
  repository: "cicd",
  blockers: null,
  unknown: "Detached HEAD",
};

beforeEach(() => apiMock.mockReset());
afterEach(() => {
  cleanup();
  closeCleanup();
});

it("explains that nothing can be deleted when every worktree is blocked", async () => {
  showRows([detached]);
  expect(await screen.findByText("There are no extra worktrees to delete")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Delete selected" }).hasAttribute("disabled")).toBe(true);
});

it("keeps the search message when a search hides every worktree", async () => {
  showRows([detached]);
  await screen.findByText("There are no extra worktrees to delete");
  fireEvent.change(screen.getByLabelText("Search workspaces"), { target: { value: "missing" } });
  expect(screen.getByText("No matching workspaces")).toBeTruthy();
});

it("points to the other groups when they hold deletable worktrees", async () => {
  showRows([{ ...detached, unknown: undefined, changes: ["notes.txt"] }]);
  expect(await screen.findByText("No worktrees in this group")).toBeTruthy();
});

it("translates every reason the server gives for keeping a workspace", () => {
  for (const reason of [
    "The main workspace cannot be deleted.",
    "Workspace setup in progress",
    "Pinned",
    "Git checkout unavailable or ownership changed",
    "Detached HEAD",
    "Nested checkout inside workspace",
    "Running terminal process",
    "Unsaved editor buffer",
    "Active agent",
  ]) {
    expect(messages, reason).toHaveProperty([reason]);
  }
});
