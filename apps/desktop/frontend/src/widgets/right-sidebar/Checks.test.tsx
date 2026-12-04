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
