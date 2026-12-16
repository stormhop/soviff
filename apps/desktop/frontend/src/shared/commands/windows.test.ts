import { describe, expect, it } from "vitest";
import { formatShortcut, matchesShortcut } from "./registry";

describe("desktop keyboard bindings", () => {
  const keys = ["mod", "shift", "p"];
  it("uses the current platform in shortcut hints", () => {
    expect(formatShortcut(keys, "win")).toBe("Ctrl+Shift+P");
    expect(formatShortcut(keys, "mac")).toBe("⌘⇧P");
  });

  it("handles a Cyrillic layout and preserves the Windows key", () => {
    const event = { key: "з", code: "KeyP", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false };
    expect(matchesShortcut(keys, event, "win")).toBe(true);
    expect(matchesShortcut(keys, { ...event, ctrlKey: false, metaKey: true }, "win")).toBe(false);
  });
});
