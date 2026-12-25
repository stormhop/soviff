// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { initTextSelection } from "./webkit";

afterEach(() => vi.unstubAllGlobals());

it("highlights only selections inside a chat transcript", () => {
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal("Highlight", class extends Set {});
  vi.stubGlobal("CSS", { highlights });
  document.body.innerHTML = "<div data-native-chat-scroll><p id=chat>Reply</p></div><p id=other>Other</p>";
  initTextSelection();
  const select = (id: string) => {
    getSelection()!.selectAllChildren(document.getElementById(id)!);
    document.dispatchEvent(new Event("selectionchange"));
    return Array.from(highlights.get("chat-selection")!, String);
  };
  expect(select("chat")).toEqual(["Reply"]);
  expect(select("other")).toEqual([]);
  select("chat");
  getSelection()!.removeAllRanges();
  document.dispatchEvent(new Event("selectionchange"));
  expect(highlights.get("chat-selection")!.size).toBe(0);
});
