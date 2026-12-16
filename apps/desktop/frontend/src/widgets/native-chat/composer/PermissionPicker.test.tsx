// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { PermissionPicker } from "./PermissionPicker";

afterEach(cleanup);

it("shows only the current permission icon and keeps the mode picker accessible", () => {
  const onSelect = vi.fn();
  render(
    <TooltipProvider>
      <PermissionPicker
        mode="full-access"
        modes={["ask", "accept-edits", "auto", "full-access", "own"]}
        provider={{ id: "antigravity", name: "Antigravity", kind: "acp", binary: "agy" }}
        onSelect={onSelect}
        focusComposer={vi.fn()}
      />
    </TooltipProvider>,
  );
  const trigger = screen.getByRole("button", { name: "Permissions: Full access" });
  expect(trigger.textContent).toBe("");
  expect(trigger.querySelectorAll("svg")).toHaveLength(1);
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  expect(screen.getByRole("menuitemradio", { name: /Ask for approval/ })).toBeTruthy();
  expect(screen.getByRole("menuitemradio", { name: /Full access/ })).toBeTruthy();
  expect(screen.queryByText("Antigravity settings")).toBeNull();
  fireEvent.click(screen.getByRole("menuitemradio", { name: /Ask for approval/ }));
  expect(onSelect).toHaveBeenCalledWith("ask");
});
