// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguagePreference } from "../../shared/i18n/language";
import { makeTab } from "../../entities/workspace-layout/model/tabs-store";
import TerminalPane from "./TerminalPane";

const pane = vi.hoisted(() => ({
  status: "",
  exitCode: undefined as number | undefined,
  notify: () => {},
  showLinkMenu: () => {},
  setVisible: () => {},
  mount: vi.fn(() => () => {}),
  connect: vi.fn(),
  discardPendingInput: vi.fn(),
  park: () => {},
  term: {
    focus: () => {},
    onSelectionChange: () => ({ dispose: () => {} }),
    onTitleChange: () => ({ dispose: () => {} }),
    registerLinkProvider: () => ({ dispose: () => {} }),
  },
}));
const apiMock = vi.hoisted(() => vi.fn(async () => ({})));

vi.mock("./pane", () => ({ getPane: () => pane, disposePane: () => {} }));
vi.mock("./TerminalAccountSwitch", () => ({ TerminalAccountSwitch: () => null }));
vi.mock("../../shared/api/client", () => ({ api: apiMock }));

beforeEach(() => {
  pane.status = "";
  pane.exitCode = undefined;
  pane.mount.mockClear();
  pane.connect.mockClear();
  pane.discardPendingInput.mockClear();
  apiMock.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  setLanguagePreference("en");
});

function exit(status: string, code: number) {
  act(() => {
    pane.status = status;
    pane.exitCode = code;
    pane.notify();
  });
}

const tab = makeTab("ws", "group", "terminal", "term", "Terminal");

it("mounts the terminal while the shell is starting", async () => {
  let finishOpen!: (value: object) => void;
  apiMock.mockReturnValueOnce(new Promise((resolve) => (finishOpen = resolve)));
  render(<TerminalPane tab={tab} focused />);
  expect(pane.mount).toHaveBeenCalledOnce();
  expect(pane.connect).not.toHaveBeenCalled();
  await act(async () => finishOpen({}));
  expect(pane.connect).toHaveBeenCalledOnce();
});

it("discards early input when the terminal fails to open", async () => {
  apiMock.mockRejectedValueOnce(new Error("open failed"));
  render(<TerminalPane tab={tab} focused />);
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toContain("open failed"),
  );
  expect(pane.discardPendingInput).toHaveBeenCalledOnce();
  expect(pane.connect).not.toHaveBeenCalled();
});

it("offers a restart after the process exits in the Russian interface", async () => {
  setLanguagePreference("ru");
  render(<TerminalPane tab={tab} focused />);
  await waitFor(() => expect(pane.mount).toHaveBeenCalled());
  expect(screen.queryByRole("button")).toBeNull();
  exit("Процесс завершён (0)", 0);
  expect(screen.getByRole("status").querySelector("button")).toBeTruthy();
});

it("reports the exit code once in the Russian interface", async () => {
  setLanguagePreference("ru");
  const onExit = vi.fn();
  render(<TerminalPane tab={tab} focused attached onExit={onExit} />);
  await waitFor(() => expect(pane.mount).toHaveBeenCalled());
  exit("Процесс завершён (128)", 128);
  act(() => pane.notify());
  expect(onExit.mock.calls).toEqual([[128]]);
});
