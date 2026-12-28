// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../shared/api/client";
import { SessionTranscript } from "./SessionTranscript";

vi.mock("../../shared/api/client", () => ({ api: vi.fn() }));
afterEach(cleanup);

it("formats agent replies and hides provider markup, keeping prompts as typed", async () => {
  vi.mocked(api).mockResolvedValue([
    { role: "User", text: "Keep **this** as typed" },
    {
      role: "Assistant",
      text: [
        "**Checks** passed in [report](/tmp/report.md).",
        "",
        "| Case | Time |",
        "| --- | --- |",
        "| Export | 637 ms |",
        "",
        "<oai-mem-citation>",
        "<citation_entries>",
        "MEMORY.md:1-2|note=[Project context]",
        "</citation_entries>",
        "<rollout_ids>",
        "internal-id",
        "</rollout_ids>",
        "</oai-mem-citation>",
      ].join("\n"),
    },
  ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SessionTranscript ws="w1" path="/session.jsonl" title="Session" folder="/repo" close={() => {}} />
    </QueryClientProvider>,
  );
  expect((await screen.findByText("Checks")).tagName).toBe("STRONG");
  expect(screen.getByRole("cell", { name: "637 ms" })).toBeTruthy();
  expect(screen.getByText("Keep **this** as typed")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "report" })).toBeNull();
  expect(screen.getByRole("log").textContent).not.toMatch(/oai-mem|internal-id/);
});
