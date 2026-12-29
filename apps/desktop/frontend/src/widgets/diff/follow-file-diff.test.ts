// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyLayout, type Tab } from "../../entities/workspace-layout/model/layout";
import { apply, currentLayout, makeTab, useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import { api } from "../../shared/api/client";
import { bufferKey, useDirty } from "../editor/buffers";
import { fileDiffEntity } from "./file-diff-entity";
import { followCommittedFiles, followFile } from "./follow-file-diff";

vi.mock("../../shared/api/client", () => ({ api: vi.fn(() => Promise.resolve({})) }));

const ws = "ws";
const file = (path: string) => ({ path, status: "M", added: 1, deleted: 0 });

function openTab(entity: string) {
  const tab = makeTab(ws, "main", "diff", entity, "a.ts");
  apply(ws, { type: "open", tab });
  return tab;
}
const entityOf = (id: string) => currentLayout(ws)!.tabs.find((tab) => tab.id === id)!.entityId;

beforeEach(() => {
  const layout = emptyLayout(ws);
  useTabsStore.setState({
    layoutByWorktree: { [ws]: layout.root },
    groupsByWorktree: { [ws]: layout.groups },
    tabsByWorktree: { [ws]: layout.tabs },
    activeGroupIdByWorktree: { [ws]: layout.activeGroupId },
  });
  useDirty.setState({ keys: {}, sections: {} });
});

describe("diff tab after a commit", () => {
  it("shows committed files in the new commit without changing the active tab", () => {
    const background = openTab(fileDiffEntity("diff:unstaged", "a.ts"));
    const active = openTab(fileDiffEntity("diff:staged", "a.ts"));
    followCommittedFiles(ws, { staged: [file("a.ts")], unstaged: [] }, "abc");
    expect(entityOf(active.id)).toBe(fileDiffEntity("diff:commit:abc", "a.ts"));
    expect(entityOf(background.id)).toBe(fileDiffEntity("diff:commit:abc", "a.ts"));
    expect(currentLayout(ws)!.groups[0].activeTabId).toBe(active.id);
  });

  it("keeps the working tree diff of a partially staged file", () => {
    const working = openTab(fileDiffEntity("diff:unstaged", "a.ts"));
    const staged = openTab(fileDiffEntity("diff:staged", "a.ts"));
    followCommittedFiles(ws, { staged: [file("a.ts")], unstaged: [file("a.ts")] }, "abc");
    expect(entityOf(working.id)).toBe(fileDiffEntity("diff:unstaged", "a.ts"));
    expect(entityOf(staged.id)).toBe(fileDiffEntity("diff:commit:abc", "a.ts"));
  });

  it("leaves other files, comparisons and unsaved edits alone", () => {
    const entities = [
      fileDiffEntity("diff:unstaged", "b.ts"),
      fileDiffEntity("diff:branch:main", "a.ts"),
      fileDiffEntity("diff:unstaged", "a.ts"),
      "diff:staged",
    ];
    const tabs = entities.map(openTab);
    useDirty.setState({ keys: { [bufferKey(ws, "a.ts")]: true } });
    followCommittedFiles(ws, { staged: [file("a.ts")], unstaged: [] }, "abc");
    expect(tabs.map((tab) => entityOf(tab.id))).toEqual(entities);
  });
});

describe("diff tab after a change outside the Git panel", () => {
  const snapshot = (head: string, staged: string[], unstaged: string[], branch = "main") =>
    ({ branch, head, staged: staged.map(file), unstaged: unstaged.map(file) });
  const follow = (tab: Tab, git: ReturnType<typeof snapshot>, cancelled = false) => {
    const current = currentLayout(ws)!.tabs.find((item) => item.id === tab.id)!;
    return followFile(current, "/repo", git, true, () => cancelled);
  };
  const lookups = () => vi.mocked(api).mock.calls.filter(([route]) => route === "git/path-commit");
  const answer = (commit: string) =>
    vi.mocked(api).mockImplementation((route) => Promise.resolve(route === "git/path-commit" ? commit : {}));

  beforeEach(() => {
    vi.mocked(api).mockClear();
    answer("c1");
  });

  it("follows the file between sections in both directions", async () => {
    const tab = openTab(fileDiffEntity("diff:unstaged", "a.ts"));
    await follow(tab, snapshot("h1", ["a.ts"], []));
    expect(entityOf(tab.id)).toBe(fileDiffEntity("diff:staged", "a.ts"));
    await follow(tab, snapshot("h1", [], ["a.ts"]));
    expect(entityOf(tab.id)).toBe(fileDiffEntity("diff:unstaged", "a.ts"));
    expect(lookups()).toEqual([]);
  });

  it("switches an open staged diff to the editable conflict even when Git lists both sides", async () => {
    const tab = openTab(fileDiffEntity("diff:staged", "a.ts"));
    const git = { ...snapshot("h1", ["a.ts"], ["a.ts"]), conflictFiles: { "a.ts": { kind: "AA", missing: false } } };
    await followFile(tab, "/repo", git, false, () => false);
    expect(entityOf(tab.id)).toBe(fileDiffEntity("diff:unstaged", "a.ts"));
    await follow(tab, snapshot("h1", ["a.ts"], []));
    expect(entityOf(tab.id)).toBe(fileDiffEntity("diff:staged", "a.ts"));
  });

  it.each(["diff:unstaged", "diff:staged", "diff:working"])("opens the commit that took the file from %s", async (scope) => {
    const tab = openTab(fileDiffEntity(scope, "a.ts"));
    await follow(tab, scope === "diff:unstaged" ? snapshot("h1", [], ["a.ts"]) : snapshot("h1", ["a.ts"], []));
    await follow(tab, snapshot("h3", [], []));
    expect(lookups()[0][1]).toMatchObject({ repo: "/repo", base: "h1", head: "h3", path: "a.ts" });
    expect(entityOf(tab.id)).toBe(fileDiffEntity("diff:commit:c1", "a.ts"));
  });

  it("shows the staged version when the file is gone from the working tree", async () => {
    const tab = openTab(fileDiffEntity("diff:working", "a.ts"));
    await follow(tab, snapshot("h1", ["a.ts"], ["a.ts"]));
    expect(entityOf(tab.id)).toBe(fileDiffEntity("diff:staged", "a.ts"));
  });

  it("shows the committed part when unstaged edits remain", async () => {
    const tab = openTab(fileDiffEntity("diff:staged", "a.ts"));
    await follow(tab, snapshot("h1", ["a.ts"], ["a.ts"]));
    await follow(tab, snapshot("h2", [], ["a.ts"]));
    expect(entityOf(tab.id)).toBe(fileDiffEntity("diff:commit:c1", "a.ts"));
  });

  it("stays after a revert, a branch switch or a commit without the file", async () => {
    const entity = fileDiffEntity("diff:unstaged", "a.ts");
    const tab = openTab(entity);
    await follow(tab, snapshot("h1", [], ["a.ts"]));
    await follow(tab, snapshot("h1", [], []));
    await follow(tab, snapshot("h2", [], [], "other"));
    expect(lookups()).toEqual([]);
    answer("");
    await follow(tab, snapshot("h2", [], []));
    expect(lookups()).toHaveLength(1);
    expect(entityOf(tab.id)).toBe(entity);
  });

  it("keeps unsaved edits in place and ignores an outdated lookup", async () => {
    const entity = fileDiffEntity("diff:unstaged", "a.ts");
    const tab = openTab(entity);
    await follow(tab, snapshot("h1", [], ["a.ts"]));
    await follow(tab, snapshot("h2", [], []), true);
    useDirty.setState({ keys: { [bufferKey(ws, "a.ts")]: true } });
    await follow(tab, snapshot("h2", [], []));
    await follow(tab, snapshot("h2", ["a.ts"], []));
    expect(entityOf(tab.id)).toBe(entity);
  });
});
