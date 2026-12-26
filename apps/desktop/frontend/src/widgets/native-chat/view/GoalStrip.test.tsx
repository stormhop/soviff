// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { goalCommand, viewCommand } from "../composer/model/slash-commands";
import { GoalStrip, goalState } from "./GoalStrip";

it("shows an idle active goal as paused", () => {
  const goal = { objective: "Ship", status: "active" };
  expect(goalState(goal, true)).toBe("working");
  expect(goalState(goal, false)).toBe("paused");
  expect(goalState({ ...goal, status: "budgetLimited" }, false)).toBe("limited");
  expect(goalState({ ...goal, status: "complete" }, true)).toBe("complete");
});

it("offers only the actions that work in the current state", () => {
  const act = vi.fn();
  const strip = (status: string, running: boolean, clearWhileRunning: boolean) => (
    <TooltipProvider>
      <GoalStrip goal={{ objective: "Ship", status }} running={running} clearWhileRunning={clearWhileRunning} onAction={act} />
    </TooltipProvider>
  );
  const names = () => screen.queryAllByRole("button").map(button => button.getAttribute("aria-label"));
  const view = render(strip("active", true, false));
  expect(names()).toEqual(["Pause goal"]);
  view.rerender(strip("active", true, true));
  expect(names()).toEqual(["Pause goal", "Clear goal"]);
  view.rerender(strip("paused", false, false));
  expect(names()).toEqual(["Resume goal", "Edit goal", "Clear goal"]);
  view.rerender(strip("complete", false, false));
  expect(names()).toEqual(["Clear goal"]);
  fireEvent.click(screen.getByRole("button", { name: "Clear goal" }));
  expect(act).toHaveBeenCalledWith("clear");
});

it("reads goal and view commands", () => {
  expect(goalCommand("/goal clear")).toBe("clear");
  expect(goalCommand("/goal Pause")).toBe("pause");
  expect(goalCommand("/goal clear the backlog")).toBe("set");
  expect(goalCommand("/goals")).toBeNull();
  expect(viewCommand("/rename New name")).toEqual({ cmd: "/rename", rest: "New name" });
  expect(viewCommand("/copy that file")).toBeNull();
  expect(viewCommand("/diff")).toEqual({ cmd: "/diff", rest: "" });
});
