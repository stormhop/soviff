// @vitest-environment jsdom
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startLiveText } from "./live-text";

let editor: Editor;
const text = () => editor.getText({ blockSeparator: "\n" });

beforeEach(() => {
  editor = new Editor({ element: document.createElement("div"), extensions: [StarterKit], content: "<p>Fix tests now</p>" });
  editor.commands.setTextSelection(4);
});
afterEach(() => editor.destroy());

it("rewrites the live text in place and leaves one undo step", () => {
  const live = startLiveText(editor, vi.fn());
  live.update("the old");
  expect(text()).toBe("Fix the old tests now");
  live.update("the");
  live.finish("the flaky");
  expect(text()).toBe("Fix the flaky tests now");
  editor.commands.undo();
  expect(text()).toBe("Fix tests now");
});

it("does not double the punctuation that follows", () => {
  editor.commands.setContent("<p>Plan: . Done</p>");
  editor.commands.setTextSelection(7);
  startLiveText(editor, vi.fn()).finish("Run tests.");
  expect(text()).toBe("Plan: Run tests. Done");
});

it("restores the replaced selection when discarded", () => {
  editor.commands.setTextSelection({ from: 5, to: 10 });
  const live = startLiveText(editor, vi.fn());
  live.update("words");
  expect(text()).toBe("Fix words now");
  live.discard();
  expect(text()).toBe("Fix tests now");
});

it("follows edits around the live text and stops when the user edits inside it", () => {
  const interrupted = vi.fn();
  const live = startLiveText(editor, interrupted);
  live.update("some");
  editor.commands.insertContentAt(1, "Please ");
  live.update("some more");
  expect(text()).toBe("Please Fix some more tests now");
  expect(interrupted).not.toHaveBeenCalled();
  editor.commands.insertContentAt(14, "X");
  expect(interrupted).toHaveBeenCalledTimes(1);
  const edited = text();
  live.finish("late");
  expect(text()).toBe(edited);
});
