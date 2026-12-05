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
      baseURL: "",
      keyEnv: "",
      ready: true,
    },
  ]);

  for (const agent of ["antigravity", "agy", "acp", "acp-custom-1"]) {
    cleanup();
    render(<AgentIcon agent={agent} />);
    const img = screen.getByRole("img", { name: "Antigravity" });
    expect(img.getAttribute("src")).toBe("/antigravity.png");
  }
});
