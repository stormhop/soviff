import { describe, expect, it } from "vitest";
import type { Item } from "../../../../entities/session/model/types";
import {
  itemToToolEntries,
  toolLatestCallLabel,
  toolLineVerb,
  toolLiveActivityText,
  toolRunIconName,
  toolRunOutcome,
  toolRunSentence,
} from "./tool-run-model";

function makeItem(overrides: Partial<Item> & Pick<Item, "id" | "kind">): Item {
  return {
    turnId: "turn-1",
    status: "completed",
    payload: {},
    ...overrides,
  };
}

describe("tool-run-model", () => {
  it("summarizes Codex commands by their read and search actions", () => {
    const entries = [
      ...itemToToolEntries(
        makeItem({
          id: "cmd-read",
          kind: "command",
          payload: { command: "/bin/zsh -lc 'cat src/a.ts'", action: "read", target: "src/a.ts", exitCode: 0 },
        }),
      ),
      ...itemToToolEntries(
        makeItem({
          id: "cmd-search",
          kind: "command",
          payload: { command: "/bin/zsh -lc 'rg TODO'", action: "search", target: "TODO", exitCode: 0 },
        }),
      ),
      ...itemToToolEntries(
        makeItem({ id: "cmd-run", kind: "command", payload: { command: "npm test", exitCode: 1 } }),
      ),
    ];
    expect(entries.map((entry) => entry.category)).toEqual(["read", "search", "unknown"]);
    expect(entries[0]).toMatchObject({ arg: "src/a.ts", path: "src/a.ts", command: "/bin/zsh -lc 'cat src/a.ts'" });
    expect(toolRunSentence(entries, false)).toBe("Read 1 file, searched 1 time, and ran 1 command");
    expect(toolRunOutcome(entries, false).failedCount).toBe(1);
  });

  it("renders a single settled command as the command itself", () => {
    const entries = itemToToolEntries(
      makeItem({
        id: "cmd-1",
        kind: "command",
        payload: { command: "npm test -- search", exitCode: 0, durationMs: 5200 },
      }),
    );
    expect(toolRunSentence(entries, false)).toBe("npm test -- search");
    expect(toolRunIconName(entries)).toBe("square-terminal");
    expect(toolRunOutcome(entries, false)).toEqual({
      declinedCount: 0,
      failedCount: 0,
      interruptedCount: 0,
      succeeded: true,
    });
  });

  it("renders live command runs with count and latest command preview", () => {
    const entries = [
      ...itemToToolEntries(
        makeItem({ id: "c1", kind: "command", payload: { command: "rg pageSize src", exitCode: 0 } }),
      ),
      ...itemToToolEntries(
        makeItem({
          id: "c2",
          kind: "command",
          status: "in_progress",
          payload: { command: "npm test -- pagination" },
        }),
      ),
    ];
    expect(toolRunSentence(entries, true)).toBe("Running 2 commands");
    expect(toolLatestCallLabel(entries, true)).toBe("npm test -- pagination");
    expect(toolRunIconName(entries)).toBe("square-terminal");
    expect(toolRunOutcome(entries, true).succeeded).toBe(false);
    expect(toolLiveActivityText(entries[1])).toBe("Running npm test -- pagination");
  });

  it("summarizes mixed categories in first-use order with wrench icon", () => {
    const entries = [
      ...itemToToolEntries(makeItem({ id: "r1", kind: "read", payload: { path: "src/search.ts" } })),
      ...itemToToolEntries(
        makeItem({
          id: "e1",
          kind: "file_change",
          payload: {
            changes: [
              { path: "src/search.ts", kind: "modified", added: 12, deleted: 19 },
              { path: "src/search.test.ts", kind: "modified", added: 8, deleted: 0 },
            ],
          },
        }),
      ),
      ...itemToToolEntries(
        makeItem({ id: "c1", kind: "command", payload: { command: "npm test -- search", exitCode: 0 } }),
      ),
    ];
    expect(toolRunSentence(entries, false)).toBe("Read 1 file, edited 2 files, and ran 1 command");
    expect(toolRunIconName(entries)).toBe("wrench");
  });

  it("joins two categories with 'and' and lowercase continuation", () => {
    const entries = [
      ...itemToToolEntries(makeItem({ id: "c1", kind: "command", payload: { command: "rg foo" } })),
      ...itemToToolEntries(
        makeItem({
          id: "e1",
          kind: "file_change",
          payload: { changes: [{ path: "src/index.ts", kind: "modified" }] },
        }),
      ),
    ];
    expect(toolRunSentence(entries, false)).toBe("Ran 1 command and edited 1 file");
  });

  it("tracks failed and interrupted counts in run outcome", () => {
    const entries = [
      ...itemToToolEntries(
        makeItem({ id: "c1", kind: "command", status: "failed", payload: { command: "npm test", exitCode: 1 } }),
      ),
      ...itemToToolEntries(
        makeItem({ id: "c2", kind: "command", status: "stopped", payload: { command: "npm run lint" } }),
      ),
    ];
    expect(toolRunOutcome(entries, false)).toEqual({
      declinedCount: 0,
      failedCount: 1,
      interruptedCount: 1,
      succeeded: false,
    });
  });

  it("keeps denied calls and unsuccessful patches out of the success summary", () => {
    const [denied] = itemToToolEntries(makeItem({ id: "c", kind: "command", status: "declined", payload: { command: "pwd" } }));
    const [failed] = itemToToolEntries(makeItem({
      id: "e", kind: "file_change", status: "failed",
      payload: { error: "Source changed", changes: [{ path: "a", diff: "+b" }] },
    }));
    expect(toolRunOutcome([denied], false)).toMatchObject({ declinedCount: 1, succeeded: false });
    expect(toolLineVerb(denied)).toBe("Declined");
    expect(failed.error).toBe("Source changed");
    expect(toolRunSentence([denied, failed], false)).toBeNull();
    const [read] = itemToToolEntries(makeItem({ id: "r", kind: "read", payload: { path: "b" } }));
    expect(toolRunSentence([read, denied, failed], false)).toBe("Read 1 file");
  });

  it("selects row verbs for settled, live, and failed tools", () => {
    const readDone = itemToToolEntries(makeItem({ id: "r1", kind: "read", payload: { path: "a.ts" } }))[0];
    const readFail = itemToToolEntries(
      makeItem({ id: "r2", kind: "read", status: "failed", payload: { path: "b.ts" } }),
    )[0];
    const webFetch = itemToToolEntries(
      makeItem({ id: "w1", kind: "web", payload: { url: "https://example.com" } }),
    )[0];
    const webSearch = itemToToolEntries(
      makeItem({ id: "w2", kind: "web", status: "in_progress", payload: { query: "vitest" } }),
    )[0];
    expect(toolLineVerb(readDone)).toBe("Read");
    expect(toolLineVerb(readFail)).toBe("Tried to read");
    expect(toolLineVerb(webFetch)).toBe("Fetched");
    expect(toolLineVerb(webSearch)).toBe("Searching the web");
  });
});
