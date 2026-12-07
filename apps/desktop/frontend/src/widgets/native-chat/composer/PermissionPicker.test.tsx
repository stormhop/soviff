// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { PermissionPicker } from "./PermissionPicker";

afterEach(cleanup);

it("renders icon-only trigger in the composer without text label or own item", () => {
  render(
    <TooltipProvider>
      <PermissionPicker
        mode="full-access"
        modes={["ask", "accept-edits", "auto", "full-access", "own"]}
        provider={{ id: "antigravity", name: "Antigravity", kind: "acp", binary: "agy" }}
        onSelect={vi.fn()}
        focusComposer={vi.fn()}
      />
    </TooltipProvider>,
  );
  const trigger = screen.getByRole("button", { name: "Permissions: Full access" });
  expect(trigger.textContent).toBe("");
  expect(trigger.className).toContain("size-7");
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  expect(screen.getByRole("menuitemradio", { name: /Ask for approval/ })).toBeTruthy();
  expect(screen.getByRole("menuitemradio", { name: /Full access/ })).toBeTruthy();
  expect(screen.queryByText("Antigravity settings")).toBeNull();
});
