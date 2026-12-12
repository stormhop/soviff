// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NativeChatDropOverlay } from "./NativeChatDropOverlay";
import {
  useNativeChatFileDrop,
  type UseNativeChatFileDropOptions,
} from "./useNativeChatFileDrop";

afterEach(cleanup);

function Harness(props: UseNativeChatFileDropOptions) {
  const { dropTargetRef, dragActive, dropTargetProps } =
    useNativeChatFileDrop(props);
  return (
    <div ref={dropTargetRef} data-testid="chat-pane" {...dropTargetProps}>
      <div data-testid="composer">composer</div>
      {dragActive && <NativeChatDropOverlay />}
    </div>
  );
}

it("shows drop overlay and attaches files on HTML5 file drop", () => {
  const onDropFiles = vi.fn();
  render(
    <Harness
      disabled={false}
      onDropFiles={onDropFiles}
      onDropProjectPath={vi.fn()}
      onDropLocalPaths={vi.fn()}
    />,
  );
  const pane = screen.getByTestId("chat-pane");
  expect(pane.getAttribute("data-file-drop-target")).toBe("chat");
  expect(screen.queryByText("Drop to attach to this chat")).toBeNull();

  const file = new File(["hello"], "notes.txt", { type: "text/plain" });
  const dataTransfer = {
    types: ["Files"],
    files: [file],
    effectAllowed: "all",
    dropEffect: "none",
    getData: () => "",
  };

  fireEvent.dragEnter(pane, { dataTransfer });
  expect(screen.getByText("Drop to attach to this chat")).toBeTruthy();
  expect(
    screen.getByText("Files are added to your message as paths the agent can read."),
  ).toBeTruthy();

  fireEvent.drop(pane, { dataTransfer });
  expect(screen.queryByText("Drop to attach to this chat")).toBeNull();
  expect(onDropFiles).toHaveBeenCalledWith([file]);
});

it("handles internal workspace file drags and ignores non-file drags", () => {
  const onDropProjectPath = vi.fn();
  render(
    <Harness
      disabled={false}
      onDropFiles={vi.fn()}
      onDropProjectPath={onDropProjectPath}
      onDropLocalPaths={vi.fn()}
    />,
  );
  const pane = screen.getByTestId("chat-pane");

  fireEvent.dragEnter(pane, {
    dataTransfer: {
      types: ["text/plain"],
      files: [],
      effectAllowed: "move",
      dropEffect: "none",
      getData: () => "queued-1",
    },
  });
  expect(screen.queryByText("Drop to attach to this chat")).toBeNull();

  const workspaceTransfer = {
    types: ["application/x-soviff-path"],
    files: [],
    effectAllowed: "copy",
    dropEffect: "none",
    getData: (type: string) =>
      type === "application/x-soviff-path" ? "src/app.ts" : "",
  };
  fireEvent.dragOver(pane, { dataTransfer: workspaceTransfer });
  expect(screen.getByText("Drop to attach to this chat")).toBeTruthy();

  fireEvent.drop(pane, { dataTransfer: workspaceTransfer });
  expect(screen.queryByText("Drop to attach to this chat")).toBeNull();
  expect(onDropProjectPath).toHaveBeenCalledWith("src/app.ts");
});

it("reacts to Wails native file-drop hover class and drop events", async () => {
  const onDropLocalPaths = vi.fn();
  render(
    <Harness
      disabled={false}
      onDropFiles={vi.fn()}
      onDropProjectPath={vi.fn()}
      onDropLocalPaths={onDropLocalPaths}
    />,
  );
  const pane = screen.getByTestId("chat-pane");
  const targetId = pane.getAttribute("data-file-drop-id");
  expect(targetId).toBeTruthy();

  await act(async () => {
    pane.classList.add("file-drop-target-active");
    await Promise.resolve();
  });
  expect(screen.getByText("Drop to attach to this chat")).toBeTruthy();

  act(() => {
    window.dispatchEvent(
      new CustomEvent("soviff:files-dropped", {
        detail: {
          targetKind: "chat",
          targetId: "other-pane",
          files: ["/tmp/ignored.txt"],
        },
      }),
    );
  });
  expect(onDropLocalPaths).not.toHaveBeenCalled();

  act(() => {
    pane.classList.remove("file-drop-target-active");
    window.dispatchEvent(
      new CustomEvent("soviff:files-dropped", {
        detail: {
          targetKind: "chat",
          targetId,
          files: ["/tmp/demo.png", "/tmp/spec.pdf"],
        },
      }),
    );
  });
  expect(screen.queryByText("Drop to attach to this chat")).toBeNull();
  expect(onDropLocalPaths).toHaveBeenCalledWith([
    "/tmp/demo.png",
    "/tmp/spec.pdf",
  ]);
});

it("disables drop target when composer is disabled", () => {
  const onDropFiles = vi.fn();
  render(
    <Harness
      disabled={true}
      onDropFiles={onDropFiles}
      onDropProjectPath={vi.fn()}
      onDropLocalPaths={vi.fn()}
    />,
  );
  const pane = screen.getByTestId("chat-pane");
  expect(pane.getAttribute("data-file-drop-target")).toBeNull();

  const file = new File(["hello"], "notes.txt", { type: "text/plain" });
  const dataTransfer = {
    types: ["Files"],
    files: [file],
    effectAllowed: "all",
    dropEffect: "copy",
    getData: () => "",
  };
  fireEvent.dragEnter(pane, { dataTransfer });
  expect(screen.queryByText("Drop to attach to this chat")).toBeNull();
  expect(dataTransfer.dropEffect).toBe("none");

  fireEvent.drop(pane, { dataTransfer });
  expect(onDropFiles).not.toHaveBeenCalled();
});
