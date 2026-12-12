// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemovalDialog } from "./RemovalDialog";

const apiMock = vi.fn();

vi.mock("../../shared/api/client", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

const row = {
  workspace: { id: "w-1", displayName: "feature", branch: "feature" },
  repository: "repo",
  changes: null,
  ignored: null,
  children: [],
  submodules: null,
  blockers: null,
  ahead: 0,
  behind: 0,
  archiveScript: "docker compose down",
  archiveFile: "soviff.yaml",
  archiveHash: "abc",
  archiveTrusted: false,
};

function renderDialog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RemovalDialog ids={["w-1"]} archive />
    </QueryClientProvider>,
  );
}

function archiveRequest() {
  const call = apiMock.mock.calls.find(([route]) => route === "workspace/archive");
  return call?.[1] as Record<string, unknown>;
}

describe("RemovalDialog archive script", () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation((route: string) =>
      route === "workspace/delete/preview"
        ? Promise.resolve({ rows: [row], token: "t" })
        : Promise.resolve(true),
    );
  });

  afterEach(() => {
    cleanup();
  });

  it("shows an unapproved script and skips it unless the user opts in", async () => {
    renderDialog();
    expect(await screen.findByText("docker compose down")).toBeTruthy();
    expect(screen.queryByText("Trust this script for future archives")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(archiveRequest()).toBeTruthy());
    expect(archiveRequest()).toMatchObject({
      skipUntrustedArchive: true,
      archiveHashes: [],
      trustArchive: false,
    });
  });

  it("sends the shown script hash when the user approves it", async () => {
    renderDialog();
    await screen.findByText("docker compose down");
    fireEvent.click(screen.getByRole("checkbox", { name: "Run the archive script" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Trust this script for future archives" }));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(archiveRequest()).toBeTruthy());
    expect(archiveRequest()).toMatchObject({
      skipUntrustedArchive: false,
      archiveHashes: ["abc"],
      trustArchive: true,
    });
  });
});
