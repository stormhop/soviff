import { afterEach, expect, it } from "vitest";
import { useTeamSelectionStore, type TeamStart } from "./team-selection-store";

afterEach(() => {
  useTeamSelectionStore.setState(useTeamSelectionStore.getInitialState());
});

const start = (): TeamStart => ({
  teamId: "dev",
  version: 1,
  prompt: "Check changes",
  settings: { mode: "ask", effort: "high" },
});

it("allows only one submission per draft while other chats stay usable", () => {
  const { begin, finish } = useTeamSelectionStore.getState();
  const home = start();
  const tab = start();
  expect(begin("home", home)).toBe(true);
  expect(begin("home", start())).toBe(false);
  expect(begin("tab", tab)).toBe(true);
  finish("home", home);
  expect(useTeamSelectionStore.getState().starts).toEqual({ tab });
});

it("keeps a failed attempt for editing and ignores late completion after retry", () => {
  const { begin, finish } = useTeamSelectionStore.getState();
  const initial = start();
  begin("home", initial);
  finish("home", initial, "Not signed in");
  expect(useTeamSelectionStore.getState().starts.home).toEqual({ ...initial, error: "Not signed in" });
  const retry = start();
  expect(begin("home", retry)).toBe(true);
  finish("home", initial);
  expect(useTeamSelectionStore.getState().starts.home).toBe(retry);
  finish("home", retry, "Unavailable");
  finish("home", useTeamSelectionStore.getState().starts.home);
  expect(useTeamSelectionStore.getState().starts.home).toBeUndefined();
});
