// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Team } from "../../../entities/session/model/generated";
import { TooltipProvider } from "../../../shared/ui/tooltip";
import { TeamsPicker } from "./TeamsPicker";

afterEach(cleanup);

function renderPicker(element: React.ReactElement) {
  return render(element, { wrapper: TooltipProvider });
}

const team: Team = {
  id: "dev",
  version: 3,
  name: "Development",
  coordinator: {
    provider: "antigravity",
    model: "Gemini 4 Neon",
    effort: "high",
  },
  implementation: { provider: "codex", model: "GPT-6.3-Astra", effort: "high" },
  review: { provider: "claude", model: "Claude Opus 5.5" },
  maxParallel: 2,
  separateWorktrees: false,
};

it("selects a saved team for a new chat", () => {
  const onSelect = vi.fn();
  renderPicker(
    <TeamsPicker teams={[team]} onSelect={onSelect} onManage={vi.fn()} />,
  );
  fireEvent.pointerDown(screen.getByRole("button", { name: "Choose a team" }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(screen.getByRole("menuitem", { name: /Development/ }));
  expect(onSelect).toHaveBeenCalledWith(team);
});

it("keeps a started chat snapshot fixed and exposes its coordinator", () => {
  const onNewChat = vi.fn();
  const onOpenCoordinator = vi.fn();
  renderPicker(
    <TeamsPicker
      teams={[]}
      team={team}
      role="implementation"
      locked
      stale
      onSelect={vi.fn()}
      onManage={vi.fn()}
      onNewChat={onNewChat}
      onOpenCoordinator={onOpenCoordinator}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Choose a team" }).textContent,
  ).toContain("Implementation");
  fireEvent.pointerDown(screen.getByRole("button", { name: "Choose a team" }), {
    button: 0,
    ctrlKey: false,
  });
  expect(
    screen.getByText(/This chat keeps its saved team composition/),
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole("menuitem", { name: "New chat with this team" }),
  );
  expect(onNewChat).toHaveBeenCalledOnce();
  fireEvent.pointerDown(screen.getByRole("button", { name: "Choose a team" }), {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(
    screen.getByRole("menuitem", { name: "Open coordinator chat" }),
  );
  expect(onOpenCoordinator).toHaveBeenCalledOnce();
});

it("offers setup while orchestration is disabled and never silently switches the chat", () => {
  const change = vi.fn();
  const manage = vi.fn();
  renderPicker(
    <TeamsPicker
      teams={[team]}
      enabled={false}
      onSelect={change}
      onManage={manage}
    />,
  );
  fireEvent.pointerDown(screen.getByRole("button", { name: "Choose a team" }), {
    button: 0,
    ctrlKey: false,
  });
  expect(screen.getByText("Orchestration is off")).toBeTruthy();
  expect(screen.queryByText(team.name)).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "Manage teams" }));
  expect(manage).toHaveBeenCalledOnce();
  expect(change).not.toHaveBeenCalled();
});

it("keeps the previous draft selection until the user refreshes it", () => {
  const change = vi.fn();
  const latest = { ...team, version: 4, name: "Updated" };
  renderPicker(
    <TeamsPicker
      teams={[latest]}
      team={team}
      stale
      onSelect={change}
      onManage={vi.fn()}
    />,
  );
  fireEvent.pointerDown(screen.getByRole("button", { name: "Choose a team" }), {
    button: 0,
    ctrlKey: false,
  });
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("menuitem", { name: "Refresh team" }));
  expect(change).toHaveBeenCalledWith(latest);
});

it("keeps the complete team name available for a compact trigger and switch menu", () => {
  const name = "Я".repeat(80);
  const selected = { ...team, name };
  const change = vi.fn();
  renderPicker(
    <TeamsPicker
      teams={[selected]}
      team={selected}
      onSelect={change}
      onManage={vi.fn()}
    />,
  );
  const trigger = screen.getByRole("button", { name: "Choose a team" });
  expect(trigger.getAttribute("aria-description")).toBe(name);
  fireEvent.keyDown(trigger, { key: "Enter" });
  expect(screen.getByRole("menu").querySelector("strong")?.textContent).toBe(
    name,
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Switch team" }));
  expect(screen.getByRole("menuitem", { name: /Я{80}/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("menuitem", { name: "Use one agent" }));
  expect(change).toHaveBeenCalledWith(undefined);
});
