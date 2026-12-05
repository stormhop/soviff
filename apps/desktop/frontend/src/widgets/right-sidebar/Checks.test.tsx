// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Checks } from "./Checks";
import { api } from "../../shared/api/client";
vi.mock("../../shared/api/client", () => ({ api: vi.fn() }));
afterEach(cleanup);
it("renders hosted review details and sends failed logs in one agent action", async () => {
  const actions = {
    open: vi.fn(),
    link: vi.fn(),
    unlink: vi.fn(),
    refresh: vi.fn(),
    details: vi.fn(),
    reply: vi.fn(),
    resolve: vi.fn(),
    react: vi.fn(),
  };
  const check = {
    id: "a",
    name: "Build",
    status: "failed" as const,
    duration: "24s",
    log: "Missing module",
  };
  render(
    <Checks
      workspaceId="ws"
      connection={{
        review: {
          number: 16,
          state: "Open",
          title: "Build notebook",
          reviewers: ["Reviewer"],
          approvals: 1,
          checks: [check],
          comments: [],
        },
        actions,
        createLabel: "Create PR",
        create: vi.fn(),
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /Build.*24s/ }));
  expect(actions.details).toHaveBeenCalledWith(check);
  fireEvent.click(screen.getByRole("button", { name: "Fix" }));
  fireEvent.click(screen.getByRole("button", { name: "Send to chat" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("git/agent-action", {
      workspaceId: "ws",
      action: "fix",
      prompt: expect.stringContaining("Missing module"),
    }),
  );
});

it("shows default branch message when on the default branch without a review", () => {
  render(<Checks workspaceId="ws" onDefaultBranch />);
  expect(screen.getByText("You're on the default branch")).toBeTruthy();
  expect(
    screen.getByText("Switch to a feature branch before creating a pull request."),
  ).toBeTruthy();
});

it("shows Create PR button when on a feature branch without a review", () => {
  const create = vi.fn();
  render(
    <Checks
      workspaceId="ws"
      onDefaultBranch={false}
      connection={{
        actions: {
          open: vi.fn(),
          refresh: vi.fn(),
          details: vi.fn(),
          reply: vi.fn(),
          resolve: vi.fn(),
          react: vi.fn(),
        },
        createLabel: "Create PR",
        create,
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Create PR" }));
  expect(create).toHaveBeenCalledTimes(1);
});
