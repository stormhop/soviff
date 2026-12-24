// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../shared/api/client";
import { queryClient } from "../../shared/api/query-client";
import { TooltipProvider } from "../../shared/ui/tooltip";
import { SkillsSettings } from "./SkillsSettings";
import { skillsQuery } from "./skills";

vi.mock("../../shared/api/client", () => ({ api: vi.fn() }));

const catalog = { skills: [], sources: [] };

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(api).mockResolvedValue(catalog);
  queryClient.setQueryData(skillsQuery.queryKey, catalog);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.useRealTimers();
});

it("keeps the refresh icon spinning when the skill list reloads instantly", async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider><SkillsSettings /></TooltipProvider>
    </QueryClientProvider>,
  );
  const button = screen.getByRole("button", { name: "Refresh" });
  expect(button.querySelector("svg.animate-spin")).toBeNull();
  fireEvent.click(button);
  await act(() => vi.advanceTimersByTimeAsync(499));
  expect(api).toHaveBeenCalledWith("skills/list", {}, expect.anything());
  expect(button.querySelector("svg.animate-spin")).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(button.querySelector("svg.animate-spin")).toBeNull();
});
