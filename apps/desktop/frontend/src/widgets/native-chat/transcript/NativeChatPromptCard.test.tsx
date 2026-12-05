// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { NativeChatPromptCard } from "./NativeChatPromptCard";
import type { Approval } from "../../../entities/session/model/types";

afterEach(cleanup);

function makeApproval(overrides: Partial<Approval> = {}): Approval {
  return {
    id: "ap-1",
    threadId: "th-1",
    turnId: "turn-1",
    itemId: "item-1",
    kind: "tool_permission",
    tool: "Bash",
    displayName: "Bash",
    summary: "Run cleanup script",
    command: "rm -rf /tmp/foo",
    options: ["allow", "deny", "always"],
    status: "pending",
    createdAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("NativeChatPromptCard", () => {
  it("renders tool approval and sends deny with feedback", () => {
    const respond = vi.fn().mockResolvedValue(undefined);
    render(
      <TooltipProvider>
        <NativeChatPromptCard
          approvals={[makeApproval()]}
          focused
          collapsed={false}
          onToggleCollapse={vi.fn()}
          respond={respond}
          onCancel={vi.fn().mockResolvedValue(undefined)}
        />
      </TooltipProvider>,
    );
    expect(screen.getByText("Allow Bash?")).toBeTruthy();
    expect(screen.getByText("rm -rf /tmp/foo")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Deny with feedback" }));
    fireEvent.change(screen.getByPlaceholderText("Tell the agent what to do instead…"), {
      target: { value: "Use trash instead" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Deny & send" }));
    expect(respond).toHaveBeenCalledWith({
      id: "ap-1",
      decision: "deny",
      feedback: "Use trash instead",
    });
  });

  it("renders plan review card and approves plan", () => {
    const respond = vi.fn().mockResolvedValue(undefined);
    render(
      <TooltipProvider>
        <NativeChatPromptCard
          approvals={[
            makeApproval({
              id: "ap-plan",
              kind: "plan",
              displayName: "Plan review",
              summary: "Review implementation plan",
              subject: { kind: "plan", text: "1. Update parser\n2. Add tests" },
              personOnly: true,
            }),
          ]}
          focused
          collapsed={false}
          onToggleCollapse={vi.fn()}
          respond={respond}
          onCancel={vi.fn().mockResolvedValue(undefined)}
        />
      </TooltipProvider>,
    );
    expect(screen.getByText("Review proposed plan")).toBeTruthy();
    expect(screen.getByText(/Update parser/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Approve & implement/ }));
    expect(respond).toHaveBeenCalledWith({
      id: "ap-plan",
      decision: "allow",
    });
  });

  it("renders structured question and submits answers", () => {
    const respond = vi.fn().mockResolvedValue(undefined);
    render(
      <TooltipProvider>
        <NativeChatPromptCard
          approvals={[
            makeApproval({
              id: "ap-q",
              kind: "question",
              summary: "Choose database",
              personOnly: true,
              questions: [
                {
                  id: "q1",
                  header: "Storage",
                  question: "Which database engine?",
                  multiSelect: true,
                  options: [
                    { id: "sqlite", label: "SQLite", description: "Embedded file" },
                    { id: "pg", label: "Postgres", description: "Network server" },
                  ],
                },
              ],
            }),
          ]}
          focused
          collapsed={false}
          onToggleCollapse={vi.fn()}
          respond={respond}
          onCancel={vi.fn().mockResolvedValue(undefined)}
        />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByText("SQLite"));
    fireEvent.click(screen.getByRole("button", { name: /Submit/ }));
    expect(respond).toHaveBeenCalledWith({
      id: "ap-q",
      decision: "answer",
      answers: [{ questionId: "q1", optionIds: ["sqlite"], other: "" }],
    });
  });

  it("collapses to prompt strip and re-expands", () => {
    const onToggle = vi.fn();
    render(
      <TooltipProvider>
        <NativeChatPromptCard
          approvals={[makeApproval()]}
          focused
          collapsed
          onToggleCollapse={onToggle}
          respond={vi.fn()}
          onCancel={vi.fn().mockResolvedValue(undefined)}
        />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Run cleanup script/ }));
    expect(onToggle).toHaveBeenCalledWith(false);
  });
});
