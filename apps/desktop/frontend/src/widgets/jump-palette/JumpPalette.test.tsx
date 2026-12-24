// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { JumpPalette } from "./JumpPalette";
import { registerJumpTaskSource, type JumpTask } from "./tasks";
import { activateTarget } from "./catalog";
import { commandRegistry } from "../../shared/commands";
import type { Target } from "./ranking";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import type { AgentSession } from "../session-history/session-library";
import type { PaletteRow } from "../command-palette/ui/PaletteSurface";

vi.mock("./catalog", async (importOriginal) => {
  const original = await importOriginal<typeof import("./catalog")>();
  const targets: Target[] = [
    ...Array.from({ length: 8 }, (_, i) => ({
      id: "tab" + i,
      title: "Chat " + i,
      detail: "Project",
      section: "Open Tabs",
      kind: "agent-session",
      time: 8 - i,
    })),
    {
      id: "workspace",
      title: "Checkout",
      detail: "main",
      section: "Workspaces",
    },
    {
      id: "project",
      title: "Project",
      detail: "Project",
      section: "Projects & Groups",
    },
  ];
  return {
    ...original,
    catalog: () => [...targets],
    activateTarget: vi.fn(async () => {}),
  };
});
vi.mock("../command-palette/ui/PaletteSurface", () => ({
  PaletteSurface: ({
    query,
    change,
    rows,
    message,
  }: {
    query: string;
    change: (q: string) => void;
    rows: PaletteRow[];
    message: string;
  }) => (
    <>
      <input
        aria-label="Query"
        value={query}
        onChange={(e) => change(e.target.value)}
      />
      {rows.map((r) => (
        <div key={r.id}>
          {r.heading && <h3>{r.heading}</h3>}
          <button onClick={() => r.run(false)}>{r.title}</button>
        </div>
      ))}
      <p>{message}</p>
    </>
  ),
}));
vi.mock("../../shared/api/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../shared/api/client")>(),
  api: vi.fn(async (route: string) => route === "sessions/agents" ? agentSessions : {}),
}));
let agentSessions: Partial<AgentSession>[] = [];
const renderPalette = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <JumpPalette close={() => {}} />
  </QueryClientProvider>,
);
afterEach(() => {
  agentSessions = [];
  useProjectsStore.setState({ byId: {} });
  useWorkspacesStore.setState({ byId: {} });
  cleanup();
  vi.clearAllMocks();
});

it("uses the empty section order, expands recents, and binds six frozen digit positions", () => {
  renderPalette();
  expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
    "Recent Chats & Terminals",
    "Recent Workspaces",
    "Projects & Groups",
    "Open Tabs",
    "Actions & Settings",
  ]);
  fireEvent.click(screen.getAllByRole("button", { name: "See more" })[0]);
  for (let n = 1; n <= 6; n++) {
    expect(commandRegistry.get("jump-" + n)?.shortcut).toEqual([
      "mod",
      String(n),
    ]);
    act(() => {
      window.dispatchEvent(new CustomEvent("jump-digit", { detail: n }));
    });
    expect(activateTarget).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "tab" + (n - 1) }),
    );
  }
});

it("aborts superseded task queries and ignores late completions", async () => {
  const requests: {
    signal: AbortSignal;
    resolve: (tasks: JumpTask[]) => void;
  }[] = [];
  const unregister = registerJumpTaskSource({
    search: (_, signal) =>
      new Promise((resolve) => requests.push({ signal, resolve })),
  });
  try {
    const view = renderPalette();
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "first" } });
    fireEvent.change(input, { target: { value: "second" } });
    expect(requests[0].signal.aborted).toBe(true);
    expect(screen.getByText("Searching tasks…")).toBeTruthy();
    const task = (title: string) => ({
      id: title,
      title,
      detail: "Task",
      open: () => {},
    });
    await act(async () => requests[1].resolve([task("new result")]));
    await act(async () => requests[0].resolve([task("old result")]));
    expect(screen.getByText("new result")).toBeTruthy();
    expect(screen.queryByText("old result")).toBeNull();
    view.unmount();
    expect(requests[1].signal.aborted).toBe(true);
  } finally {
    unregister();
  }
});

it("finds sessions started in other apps and never offers a worktree", async () => {
  useProjectsStore.setState({ byId: { api: { id: "api", displayName: "API", kind: "git" } as never } });
  useWorkspacesStore.setState({ byId: { main: { id: "main", projectId: "api" } as never } });
  const session = { agent: "codex" as const, workspaceId: "main", messages: 2, updatedAt: "2026-12-24T10:00:00Z", preview: "" };
  agentSessions = [
    { ...session, id: "outside", path: "/outside", title: "Parser from terminal" },
    { ...session, id: "linked", path: "/linked", title: "Parser already open", chatId: "chat" },
  ];
  renderPalette();
  expect(await screen.findByRole("heading", { name: "Agent Sessions" })).toBeTruthy();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "parser" } });
  fireEvent.click(screen.getByRole("button", { name: "Parser from terminal" }));
  expect(activateTarget).toHaveBeenLastCalledWith(
    expect.objectContaining({ session: expect.objectContaining({ id: "outside" }) }),
    false,
  );
  expect(screen.queryByText("Parser already open")).toBeNull();
  expect(screen.queryByText(/Create worktree/)).toBeNull();
});
