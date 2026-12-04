// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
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
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("uses the Orca empty section order, expands recents, and binds six frozen digit positions", () => {
  render(<JumpPalette close={() => {}} />);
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
    const view = render(<JumpPalette close={() => {}} />);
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
