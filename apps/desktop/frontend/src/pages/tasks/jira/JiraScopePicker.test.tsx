// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EnglishUI } from "../../../shared/i18n/use-translate";
import { jiraApi } from "./api";
import { loadJiraState, loadSavedProjectKey, saveJiraState, saveSelectedProjectKey } from "./helpers";
import { JiraBoardPicker, JiraBoardStart, JiraProjectPicker } from "./JiraScopePicker";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView = () => {};
beforeEach(() => {
  vi.spyOn(jiraApi, "boards").mockResolvedValue([{ id: 7, name: "Atlas Kanban" }, { id: 8, name: "Operations" }] as Awaited<ReturnType<typeof jiraApi.boards>>);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const show = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}><EnglishUI value>{node}</EnglishUI></QueryClientProvider>);
const options = () => screen.getAllByRole("option").map((row) => row.textContent);

it("reads the board and the project saved by earlier versions", () => {
  localStorage.setItem("soviff.jira.selected-project.v1:work:site", "APP");
  localStorage.setItem("soviff.jira.board.work:site", '{"id":7,"name":"Atlas Kanban"}');
  expect(loadSavedProjectKey("work:site")).toBe("APP");
  saveSelectedProjectKey("", "work:site");
  expect([loadSavedProjectKey("work:site"), loadJiraState("board", "work:site", null)]).toEqual(["", { id: 7, name: "Atlas Kanban" }]);
  saveJiraState("board", "work:site", { id: 0, name: "" });
  expect(loadJiraState("board", "work:site", null)).toEqual({ id: 0, name: "" });
});

it("offers only boards on the board and only projects in the list", async () => {
  const pick = vi.fn();
  const { unmount } = show(<JiraBoardPicker siteId="site" board={{ id: 7, name: "Atlas Kanban" }} onSelect={pick} />);
  fireEvent.click(screen.getByRole("button", { name: "Jira board: Atlas Kanban" }));
  await screen.findByRole("option", { name: "Operations" });
  expect(options()).toEqual(["Atlas Kanban", "Operations", "Without a board: by status"]);
  fireEvent.click(screen.getByRole("option", { name: "Operations" }));
  expect(pick).toHaveBeenCalledWith({ id: 8, name: "Operations" });
  unmount();

  show(<JiraProjectPicker projectKey="" projects={[{ id: "1", key: "APP", name: "Atlas" }, { id: "2", key: "OPS", name: "Operations" }]} onSelect={pick} />);
  fireEvent.click(screen.getByRole("button", { name: "Jira project: All Jira projects" }));
  expect(options()).toEqual(["All Jira projects", "APPAtlas", "OPSOperations"]);
  fireEvent.change(screen.getByPlaceholderText("Filter projects…"), { target: { value: "ops" } });
  expect(options()).toEqual(["OPSOperations"]);
  fireEvent.click(screen.getByRole("option"));
  expect(pick).toHaveBeenLastCalledWith("OPS");
});

it("searches boards on the first screen", async () => {
  const pick = vi.fn();
  show(<JiraBoardStart siteId="site" onSelect={pick} />);
  await screen.findByRole("option", { name: "Atlas Kanban" });
  fireEvent.change(screen.getByPlaceholderText("Search boards"), { target: { value: "oper" } });
  expect(options()).toEqual(["Operations", "Without a board: by status"]);
  fireEvent.click(screen.getByRole("option", { name: "Without a board: by status" }));
  expect(pick).toHaveBeenCalledWith({ id: 0, name: "" });
});
