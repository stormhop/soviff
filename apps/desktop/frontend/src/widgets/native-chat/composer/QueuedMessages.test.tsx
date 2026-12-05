// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { QueuedMessages } from "./QueuedMessages";

afterEach(cleanup);

describe("QueuedMessages", () => {
  it("renders paused banner, returned error item, and invokes actions", () => {
    const onResume = vi.fn();
    const onClearAll = vi.fn();
    const onSendAll = vi.fn();
    const onRetry = vi.fn();
    const onRemove = vi.fn();

    render(
      <TooltipProvider>
        <QueuedMessages
          queued={[
            { id: "q-1", text: "Fix build", state: "waiting" },
            { id: "q-2", text: "Add docs", state: "waiting" },
            { id: "q-3", text: "Run lint", state: "returned", returnError: "Workspace busy" },
          ]}
          paused
          pauseReason="stopped"
          running={false}
          onEdit={vi.fn().mockResolvedValue(undefined)}
          onReorder={vi.fn().mockResolvedValue(undefined)}
          onRemove={onRemove}
          onResume={onResume}
          onClearAll={onClearAll}
          onSendAll={onSendAll}
          onRetry={onRetry}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText(/Paused after stop/)).toBeTruthy();
    expect(screen.getByText("Workspace busy")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onResume).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Send all" }));
    expect(onSendAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry queued message" }));
    expect(onRetry).toHaveBeenCalledWith("q-3");

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });

  it("highlights head waiting item when steerHeadPreview is active", () => {
    const { container } = render(
      <TooltipProvider>
        <QueuedMessages
          queued={[
            { id: "q-1", text: "Next message", state: "waiting" },
            { id: "q-2", text: "Later message", state: "waiting" },
          ]}
          running
          steerHeadPreview
          onEdit={vi.fn().mockResolvedValue(undefined)}
          onReorder={vi.fn().mockResolvedValue(undefined)}
          onRemove={vi.fn()}
        />
      </TooltipProvider>,
    );
    const highlighted = container.querySelectorAll("[data-native-chat-steer-preview='steer-queued']");
    expect(highlighted.length).toBe(1);
    expect(highlighted[0].textContent).toContain("Next message");
  });
});
