// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { trackChatHeight, trackWidthSteps } from "./pane-size";

let resize: () => void;
const disconnect = vi.fn();

beforeEach(() => {
  disconnect.mockClear();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect = disconnect;
  });
});
afterEach(() => vi.unstubAllGlobals());

function sized(property: "clientWidth" | "clientHeight", initial: number) {
  const node = document.createElement("div");
  let size = initial;
  Object.defineProperty(node, property, { get: () => size });
  return { node, set: (next: number) => { size = next; resize(); } };
}

it("marks the width steps a pane is narrower than", () => {
  const { node, set } = sized("clientWidth", 400);
  const stop = trackWidthSteps(node, [380, 260]);
  expect(node.dataset.narrow).toBe("");
  set(300);
  expect(node.dataset.narrow).toBe("380");
  set(200);
  expect(node.dataset.narrow).toBe("380 260");
  set(0);
  expect(node.dataset.narrow).toBe("380 260");
  stop?.();
  expect(disconnect).toHaveBeenCalledOnce();
});

it("gives the workers panel the height of its chat", () => {
  const { node: root, set } = sized("clientHeight", 700);
  root.dataset.nativeChatRoot = "true";
  const dock = root.appendChild(document.createElement("div"));
  trackChatHeight(dock);
  expect(dock.style.getPropertyValue("--chat-height")).toBe("700px");
  set(420);
  expect(dock.style.getPropertyValue("--chat-height")).toBe("420px");
});
