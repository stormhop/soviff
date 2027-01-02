// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AgentIcon } from "./agent-icon";
import { queryClient, queryKeys } from "../api/query-client";

afterEach(() => {
  cleanup();
  queryClient.clear();
});

it("renders antigravity image for antigravity, agy, acp, and cached acp providers", () => {
  queryClient.setQueryData(queryKeys.providers(), [
    {
      id: "acp-custom-1",
      name: "Antigravity",
      kind: "acp",
      binary: "/usr/local/bin/agy",
      model: "",
      ready: true,
    },
  ]);

  for (const agent of ["antigravity", "agy", "acp", "acp-custom-1"]) {
    cleanup();
    render(<AgentIcon agent={agent} />);
    const img = screen.getByRole("img", { name: "Antigravity" });
    expect(img.getAttribute("src")).toBe("/agents/antigravity.svg");
  }
});

it("uses the same brand icons for built-in providers, aliases and custom profiles", () => {
  queryClient.setQueryData(queryKeys.providers(), [
    { id: "team", name: "Team profile", kind: "codex" },
    { id: "work", name: "Work profile", kind: "claude" },
  ]);
  for (const [agent, label, file] of [
    ["codex", "Codex", "codex"],
    ["OpenAI", "Codex", "codex"],
    ["team", "Codex", "codex"],
    ["Claude Code", "Claude Code", "claude"],
    ["work", "Claude Code", "claude"],
  ]) {
    const view = render(<AgentIcon agent={agent} className="size-4" />);
    const icon = screen.getByRole("img", { name: label });
    expect(icon.getAttribute("src")).toBe("/agents/" + file + ".svg");
    expect(icon.classList.contains("size-4")).toBe(true);
    view.unmount();
  }
  render(<AgentIcon agent="Local" />);
  expect(screen.getByRole("img", { name: "Local" }).textContent).toBe("L");
});
