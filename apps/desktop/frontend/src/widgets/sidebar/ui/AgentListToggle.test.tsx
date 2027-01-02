// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Thread } from "../../../entities/session/model/types";
import { setLanguagePreference } from "../../../shared/i18n/language";
import { AgentListToggle } from "./AgentListToggle";

afterEach(() => {
  cleanup();
  setLanguagePreference("system");
});

it.each([[2, "2 агента"], [5, "5 агентов"], [21, "21 агент"]] as const)("labels the open list of %i agents", (count, label) => {
  setLanguagePreference("ru");
  const threads = Array.from({ length: count }, (_, i) => ({ id: String(i), provider: "codex" } as Thread));
  render(<AgentListToggle threads={threads} name="main" defaultProvider="codex" collapsed={false} toggle={vi.fn()} />);
  expect(screen.getByRole("button", { expanded: true }).textContent).toBe(label);
});

it("shows the most urgent status even when the session is past the two visible icons", () => {
  const summary = (status: string, unread = false) => (
    <AgentListToggle
      threads={[
        { id: "first", provider: "codex", status: "completed" },
        { id: "second", provider: "claude", status: "completed" },
        { id: "third", provider: "antigravity", status, unread },
      ] as Thread[]}
      defaultProvider="codex"
      name="main"
      collapsed
      toggle={vi.fn()}
    />
  );
  const view = render(summary("waiting_approval"));
  const button = screen.getByRole("button", { name: "Expand sessions in main" });
  expect(button.textContent).toBe("+1");
  expect(screen.getAllByRole("img")).toEqual([
    screen.getByRole("img", { name: "Needs attention" }),
    screen.getByRole("img", { name: "Codex" }),
    screen.getByRole("img", { name: "Claude Code" }),
  ]);
  view.rerender(summary("completed", true));
  expect(screen.getByRole("img", { name: "Unread" })).toBeTruthy();
  view.rerender(summary("completed"));
  expect(screen.getByRole("img", { name: "Done" })).toBeTruthy();
});
