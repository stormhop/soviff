import { afterEach, expect, it, vi } from "vitest";
import { closeTerminal, openTerminal } from "./sessions";

const api = vi.hoisted(() => vi.fn());
vi.mock("../../shared/api/client", () => ({ api }));
vi.mock("../../shared/api/activity", () => ({ reportError: vi.fn() }));

afterEach(() => api.mockReset());

function server() {
  const live = new Set<string>();
  const gates: (() => void)[] = [];
  api.mockImplementation(async (route: string, { id }: { id: string }) => {
    if (route === "pty/open") {
      await new Promise<void>((resolve) => gates.push(resolve));
      live.add(id);
      return {};
    }
    if (!live.delete(id)) throw new Error("Unknown terminal");
    return true;
  });
  return { live, gates };
}

it("stops a terminal that finishes opening after its tab closed", async () => {
  const { live, gates } = server();
  const opened = openTerminal({ id: "late", workspaceId: "ws" });
  await closeTerminal("late");
  gates[0]();
  await opened;
  await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(3));
  expect([...live]).toEqual([]);
});

it("keeps a terminal reopened before the first request finished", async () => {
  const { live, gates } = server();
  const first = openTerminal({ id: "again", workspaceId: "ws" });
  await closeTerminal("again");
  const second = openTerminal({ id: "again", workspaceId: "ws" });
  gates.forEach((open) => open());
  await Promise.all([first, second]);
  await Promise.resolve();
  expect([...live]).toEqual(["again"]);
});

it("reports a failed close", async () => {
  api.mockRejectedValue(new Error("Unavailable"));
  await expect(closeTerminal("busy")).rejects.toThrow("Unavailable");
});
