// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../shared/ui/tooltip";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import { SourceControl } from "./SourceControl";
import type { GitState } from "../../shared/api/query-client";

const apiMock = vi.fn();

vi.mock("../../shared/api/client", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

function baseState(patch: Partial<GitState> = {}): GitState {
  return {
    repo: "/tmp/repo",
    branch: "main",
    head: "1111111111111111111111111111111111111111",
    indexTree: "2222222222222222222222222222222222222222",
    author: "Test User <test@example.invalid>",
    staged: [{ path: "app.ts", status: "M", added: 1, deleted: 0 }],
    unstaged: [],
    remotes: ["origin"],
    remoteURLs: { origin: ["https://github.com/org/repo.git"] },
    preferredRemote: "origin",
    upstreamRemote: "origin",
    upstreamBranch: "main",
    ahead: 0,
    behind: 0,
    conflicted: false,
    ...patch,
  };
}

function renderSourceControl(state: GitState, operation = "") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  apiMock.mockImplementation((route: string) => {
    if (route === "git/state") return Promise.resolve(state);
    if (route === "git/operation/state") return Promise.resolve(operation);
    if (route === "git/branches") return Promise.resolve({ refs: ["origin/main"], primary: "origin/main" });
    if (route === "git/numstat-breakdown") return Promise.resolve({ Source: { added: 1, deleted: 0 } });
    if (route === "diff/comments") return Promise.resolve([]);
    if (route === "git/history") return Promise.resolve({ ahead: state.ahead ?? 0, behind: state.behind ?? 0, branch: false, items: [] });
    return Promise.resolve({});
  });

  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SourceControl ws="ws-test" repo={state.repo} base="origin/main" onReveal={() => {}} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("SourceControl error handling and edge cases", () => {
  beforeEach(() => {
    localStorage.clear();
    apiMock.mockReset();
    useProjectsStore.setState({
      ids: ["p-1"],
      byId: {
        "p-1": {
          id: "p-1",
          displayName: "Repo",
          path: "/tmp/repo",
          kind: "git",
          badgeColor: "blue",
          addedAt: "2026-01-01T00:00:00Z",
          sortOrder: 0,
        },
      },
      loaded: true,
    });
    useWorkspacesStore.setState({
      byId: {
        "ws-test": {
          id: "ws-test",
          projectId: "p-1",
          displayName: "main",
          path: "/tmp/repo",
          branch: "main",
          kind: "worktree",
          isMain: true,
          comment: "",
          isArchived: false,
          isSleeping: false,
          isUnread: false,
          isPinned: false,
          isMuted: false,
          sortOrder: 0,
          createdAt: "2026-01-01T00:00:00Z",
          added: 0,
          deleted: 0,
          lastActivityAt: "2026-01-01T00:00:00Z",
          status: "idle",
        },
      },
    });
    useSettingsStore.setState((s) => ({
      ...s,
      settings: {
        ...s.settings,
        pushAfter: false,
      },
    }));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows multiline hook output, preserves commit draft, allows Fix with AI, and dismisses cleanly", async () => {
    const state = baseState();
    renderSourceControl(state);

    const composer = await screen.findByLabelText("Commit message");
    fireEvent.change(composer, { target: { value: "Fix linting" } });

    apiMock.mockImplementation((route: string) => {
      if (route === "git/commit") {
        return Promise.reject(
          Object.assign(new Error("pre-commit declined\nline 12: trailing space\neslint exit 1"), {
            code: "git_hook_failed",
          }),
        );
      }
      if (route === "git/state") return Promise.resolve(state);
      if (route === "git/operation/state") return Promise.resolve("");
      if (route === "git/branches") return Promise.resolve({ refs: ["origin/main"], primary: "origin/main" });
      if (route === "git/numstat-breakdown") return Promise.resolve({});
      if (route === "diff/comments") return Promise.resolve([]);
      if (route === "git/history") return Promise.resolve({ ahead: 0, behind: 0, branch: false, items: [] });
      return Promise.resolve({});
    });

    fireEvent.click(screen.getByRole("button", { name: "Commit" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("pre-commit declined");
    expect(screen.getByText(/line 12: trailing space/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Fix with AI/ })).toBeTruthy();
    expect((screen.getByLabelText("Commit message") as HTMLTextAreaElement).value).toBe("Fix linting");

    await waitFor(() => {
      expect((screen.getByRole("button", { name: "Commit" }) as HTMLButtonElement).disabled).toBe(false);
    });

    fireEvent.click(screen.getByRole("button", { name: "Dismiss error" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders inline author identity fields on git_identity_required without Fix with AI and retries commit", async () => {
    const state = baseState({ author: "" });
    renderSourceControl(state);

    const composer = await screen.findByLabelText("Commit message");
    fireEvent.change(composer, { target: { value: "Initial commit" } });

    let attempts = 0;
    apiMock.mockImplementation((route: string, body?: Record<string, unknown>) => {
      if (route === "git/commit") {
        attempts += 1;
        if (attempts === 1) {
          return Promise.reject(
            Object.assign(new Error("Enter a name and email for this commit"), {
              code: "git_identity_required",
            }),
          );
        }
        expect(body?.authorName).toBe("Jane Dev");
        expect(body?.authorEmail).toBe("jane@example.invalid");
        return Promise.resolve({ message: "Created commit abc1234", head: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" });
      }
      if (route === "git/state") return Promise.resolve(state);
      if (route === "git/operation/state") return Promise.resolve("");
      if (route === "git/branches") return Promise.resolve({ refs: ["origin/main"], primary: "origin/main" });
      if (route === "git/numstat-breakdown") return Promise.resolve({});
      if (route === "diff/comments") return Promise.resolve([]);
      if (route === "git/history") return Promise.resolve({ ahead: 0, behind: 0, branch: false, items: [] });
      return Promise.resolve({});
    });

    fireEvent.click(screen.getByRole("button", { name: "Commit" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Enter a name and email for this commit");
    expect(screen.queryByRole("button", { name: /Fix with AI/ })).toBeNull();

    fireEvent.change(screen.getByLabelText("Author name"), { target: { value: "Jane Dev" } });
    fireEvent.change(screen.getByLabelText("Author email"), { target: { value: "jane@example.invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Retry Commit" }));

    await waitFor(() => expect(attempts).toBe(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect((screen.getByLabelText("Commit message") as HTMLTextAreaElement).value).toBe("");
  });

  it("handles partial Commit & Push failure by clearing draft, omitting Fix with AI, and showing push recovery actions", async () => {
    const state = baseState();
    renderSourceControl(state);

    const composer = await screen.findByLabelText("Commit message");
    fireEvent.change(composer, { target: { value: "Ship feature" } });

    apiMock.mockImplementation((route: string) => {
      if (route === "git/commit") {
        return Promise.resolve({ message: "Created commit deadbee", head: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef" });
      }
      if (route === "git/push") {
        return Promise.reject(
          Object.assign(
            new Error(
              "Push rejected because the remote branch has newer commits. Pull or sync before pushing.\nPush to origin/main: ! [rejected] HEAD -> refs/heads/main (non-fast-forward)",
            ),
            { code: "git_push_rejected" },
          ),
        );
      }
      if (route === "git/state") return Promise.resolve(state);
      if (route === "git/operation/state") return Promise.resolve("");
      if (route === "git/branches") return Promise.resolve({ refs: ["origin/main"], primary: "origin/main" });
      if (route === "git/numstat-breakdown") return Promise.resolve({});
      if (route === "diff/comments") return Promise.resolve([]);
      if (route === "git/history") return Promise.resolve({ ahead: 0, behind: 0, branch: false, items: [] });
      return Promise.resolve({});
    });

    fireEvent.pointerDown(screen.getByRole("button", { name: "More Git actions" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Commit & Push" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Committed deadbee, but push failed");
    expect(screen.getByText(/non-fast-forward/)).toBeTruthy();
    expect((screen.getByLabelText("Commit message") as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByRole("button", { name: /Fix with AI/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Pull" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sync" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fetch" })).toBeTruthy();
  });

  it("asks before skipping a commit and sends the reviewed checkout", async () => {
    const state = baseState({ staged: [] });
    renderSourceControl(state, "am");
    await screen.findByText("git am in progress");
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));
    const dialog = screen.getByRole("alertdialog", { name: "Skip" });
    expect(apiMock.mock.calls.some(([route]) => route === "git/operation/skip")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith("git/operation/skip", expect.objectContaining({
      action: "am",
      expectedHead: state.head,
      expectedBranch: state.branch,
      expectedIndex: state.indexTree,
    })));
  });

  it("reports hidden files and stages all of them", async () => {
    renderSourceControl(baseState({ staged: [], unstaged: [{ path: "a.txt", status: "?" }], hiddenFiles: 45000 }));
    await screen.findByText("45000 new files are not shown. Add generated folders to .gitignore.");
    expect(screen.getByRole("button", { name: "Discard shown files" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stage all" }));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith("git/stage-all", expect.anything()));
    const call = apiMock.mock.calls.find(([route]) => route === "git/stage-all");
    expect(call?.[1]).not.toHaveProperty("paths");
  });

  it("does not offer Skip for a merge", async () => {
    renderSourceControl(baseState(), "merge");
    await screen.findByText("Merge in progress");
    expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
    expect(screen.getByRole("button", { name: "Abort" })).toBeTruthy();
  });

  it("shows a lock summary and the index path without offering Fix with AI", async () => {
    const state = baseState();
    renderSourceControl(state);

    const composer = await screen.findByLabelText("Commit message");
    fireEvent.change(composer, { target: { value: "Locked attempt" } });

    apiMock.mockImplementation((route: string) => {
      if (route === "git/commit") {
        return Promise.reject(
          Object.assign(new Error("Another Git process appears to be running (/tmp/repo/.git/index.lock exists)."), {
            code: "git_index_locked",
          }),
        );
      }
      if (route === "git/state") return Promise.resolve(state);
      if (route === "git/operation/state") return Promise.resolve("");
      if (route === "git/branches") return Promise.resolve({ refs: ["origin/main"], primary: "origin/main" });
      if (route === "git/numstat-breakdown") return Promise.resolve({});
      if (route === "diff/comments") return Promise.resolve([]);
      if (route === "git/history") return Promise.resolve({ ahead: 0, behind: 0, branch: false, items: [] });
      return Promise.resolve({});
    });

    fireEvent.click(screen.getByRole("button", { name: "Commit" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Git index locked");
    expect(screen.getByText(/index\.lock exists/).textContent).toContain("/tmp/repo/.git/index.lock");
    expect(screen.queryByRole("button", { name: /Fix with AI/ })).toBeNull();
  });

  it("disables Publish Branch and Commit & Push on detached HEAD and unborn HEAD", async () => {
    const detachedState = baseState({
      branch: "",
      upstreamRemote: "",
      upstreamBranch: "",
      staged: [],
    });
    renderSourceControl(detachedState);
    const publishBtn = (await screen.findByRole("button", { name: "Publish Branch" })) as HTMLButtonElement;
    expect(publishBtn.disabled).toBe(true);
    cleanup();

    const unbornState = baseState({
      head: "",
      upstreamRemote: "",
      upstreamBranch: "",
      staged: [],
    });
    renderSourceControl(unbornState);
    const unbornPublish = (await screen.findByRole("button", { name: "Publish Branch" })) as HTMLButtonElement;
    expect(unbornPublish.disabled).toBe(true);
    cleanup();

    const detachedWithStaged = baseState({
      branch: "",
      upstreamRemote: "",
      upstreamBranch: "",
    });
    renderSourceControl(detachedWithStaged);
    await screen.findByRole("button", { name: "Commit" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "More Git actions" }), { button: 0, ctrlKey: false });
    const commitAndPushItem = await screen.findByRole("menuitem", { name: "Commit & Push" });
    expect(commitAndPushItem.getAttribute("aria-disabled")).toBe("true");
  });

  it("locks the commit message until a file is staged, except while amending", async () => {
    renderSourceControl(baseState({ staged: [], unstaged: [{ path: "app.ts", status: "M", added: 1, deleted: 0 }], head: "a".repeat(40) }));
    const composer = (await screen.findByLabelText("Commit message")) as HTMLTextAreaElement;
    expect(composer.disabled).toBe(true);
    expect(composer.placeholder).toBe("Stage at least one file to commit");

    fireEvent.pointerDown(screen.getByRole("button", { name: "More Git actions" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Amend Last Commit" }));
    await screen.findByRole("alertdialog", { name: "Amend" });
    expect(composer.disabled).toBe(false);
    expect(composer.placeholder).toBe("Commit message");
  });

  it("auto-grows the commit message textarea for wrapped text and scrolls past max-height", async () => {
    renderSourceControl(baseState());
    const composer = (await screen.findByLabelText("Commit message")) as HTMLTextAreaElement;

    let simulatedScrollHeight = 62;
    vi.spyOn(composer, "scrollHeight", "get").mockImplementation(() => simulatedScrollHeight);
    const originalGetComputedStyle = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
      if (el === composer) {
        return {
          boxSizing: "border-box",
          borderTopWidth: "1px",
          borderBottomWidth: "1px",
          maxHeight: "220px",
        } as CSSStyleDeclaration;
      }
      return originalGetComputedStyle(el);
    });

    simulatedScrollHeight = 112;
    fireEvent.change(composer, {
      target: { value: "Исправить название статьи на Pano3DBench в комментарии русской версии" },
    });
    expect(composer.style.height).toBe("114px");
    expect(composer.style.overflowY).toBe("hidden");

    simulatedScrollHeight = 320;
    fireEvent.change(composer, {
      target: { value: "Very long commit message ".repeat(30) },
    });
    expect(composer.style.height).toBe("220px");
    expect(composer.style.overflowY).toBe("auto");

    simulatedScrollHeight = 62;
    fireEvent.change(composer, { target: { value: "" } });
    expect(composer.style.height).toBe("64px");
    expect(composer.style.overflowY).toBe("hidden");
  });

  it("lists, applies, saves, and slash-completes per-project commit templates", async () => {
    const state = baseState({ branch: "feat/SOV-99-templates" });
    const stored = [
      {
        id: "tpl-1",
        scope: "p-1",
        label: "Ticket prefix",
        text: "[{{ticket}}] ",
        mode: "prefix",
        pinned: true,
        sortOrder: 0,
      },
      {
        id: "tpl-2",
        scope: "global",
        label: "WIP",
        text: "chore: wip",
        mode: "replace",
        pinned: false,
        sortOrder: 1,
      },
    ];
    useSettingsStore.setState((s) => ({
      ...s,
      settings: { ...s.settings, spaces: [{ id: "work", name: "Work", color: "blue", icon: "layers" }] },
    }));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    apiMock.mockImplementation((route: string, body?: Record<string, unknown>) => {
      if (route === "git/state") return Promise.resolve(state);
      if (route === "git/operation/state") return Promise.resolve("");
      if (route === "git/branches") return Promise.resolve({ refs: ["origin/main"], primary: "origin/main" });
      if (route === "git/numstat-breakdown") return Promise.resolve({});
      if (route === "diff/comments") return Promise.resolve([]);
      if (route === "git/history") return Promise.resolve({ ahead: 0, behind: 0, branch: false, items: [] });
      if (route === "commit-templates/list") return Promise.resolve([...stored]);
      if (route === "commit-templates/save") {
        const tpl = body?.commitTemplate as (typeof stored)[number];
        const idx = stored.findIndex((item) => item.id === tpl.id);
        if (idx >= 0) stored[idx] = tpl;
        else stored.unshift(tpl);
        return Promise.resolve(tpl);
      }
      if (route === "commit-templates/delete") {
        const tpl = body?.commitTemplate as { id: string };
        const idx = stored.findIndex((item) => item.id === tpl.id);
        if (idx >= 0) stored.splice(idx, 1);
        return Promise.resolve(true);
      }
      return Promise.resolve({});
    });

    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <SourceControl ws="ws-test" repo={state.repo} base="origin/main" onReveal={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>,
    );

    const composer = (await screen.findByLabelText("Commit message")) as HTMLTextAreaElement;
    const trigger = await screen.findByRole("button", { name: "Commit templates" });
    await waitFor(() => expect(trigger.textContent).toContain("1"));

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByText("Ticket prefix"));
    expect(composer.value).toBe("[SOV-99] ");

    fireEvent.change(composer, { target: { value: "docs: update architecture notes" } });
    const saveBtn = await screen.findByRole("button", { name: "Save as commit template" });
    fireEvent.click(saveBtn);

    const labelInput = await screen.findByPlaceholderText("e.g. UI feature");
    fireEvent.change(labelInput, { target: { value: "Arch docs" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(stored.some((item) => item.label === "Arch docs" && item.scope === "p-1")).toBe(true));

    fireEvent.change(composer, { target: { value: "feat: [SOV-99-templates] Move the helper" } });
    fireEvent.click(await screen.findByRole("button", { name: "Save as commit template" }));
    const textInput = (await screen.findByPlaceholderText("feat(ui):")) as HTMLTextAreaElement;
    expect(textInput.value).toBe("feat: [{{branch-tail}}] ");
    fireEvent.change(screen.getByPlaceholderText("e.g. UI feature"), { target: { value: "Team format" } });
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Scope" }), { key: "Enter" });
    fireEvent.keyDown(await screen.findByRole("option", { name: "Space: Work" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    await waitFor(() => expect(stored.find((item) => item.label === "Team format")).toMatchObject({
      scope: "space:work", text: "feat: [{{branch-tail}}] ", mode: "prefix",
    }));
    await screen.findByRole("button", { name: "Saved commit template" });
    expect(apiMock).toHaveBeenCalledWith("commit-templates/list", { projectId: "p-1", spaceId: "work" });

    fireEvent.change(composer, { target: { value: "Move another helper" } });
    fireEvent.click(trigger);
    expect(await screen.findByText("Space: Work")).toBeTruthy();
    fireEvent.click(screen.getByText("Team format"));
    expect(composer.value).toBe("feat: [SOV-99-templates] Move another helper");

    fireEvent.change(composer, { target: { value: "/wip" } });
    const option = await screen.findByRole("option");
    expect(option.textContent).toContain("WIP");
    fireEvent.keyDown(composer, { key: "Enter" });
    expect(composer.value).toBe("chore: wip");
  });

  it("renders added and deleted line counts in compact list mode including deferred untracked files", async () => {
    const state = baseState({
      deferredCounts: true,
      staged: [{ path: "staged.ts", status: "A", added: 14, deleted: 0 }],
      unstaged: [
        { path: "modified.ts", status: "M", added: 8, deleted: 3 },
        { path: "removed.ts", status: "D", added: 0, deleted: 12 },
        { path: "new.ts", status: "?", added: 0, deleted: 0 },
      ],
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    apiMock.mockImplementation((route: string, body?: Record<string, unknown>) => {
      if (route === "git/state") return Promise.resolve(state);
      if (route === "git/operation/state") return Promise.resolve("");
      if (route === "git/branches") return Promise.resolve({ refs: ["origin/main"], primary: "origin/main" });
      if (route === "git/numstat-breakdown") return Promise.resolve({});
      if (route === "diff/comments") return Promise.resolve([]);
      if (route === "git/history") return Promise.resolve({ ahead: 0, behind: 0, branch: false, items: [] });
      if (route === "fs/line-counts") {
        expect(body?.paths).toEqual(["new.ts"]);
        return Promise.resolve({ "new.ts": 27 });
      }
      return Promise.resolve({});
    });

    const { container } = render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <SourceControl ws="ws-test" repo={state.repo} base="origin/main" onReveal={() => {}} />
        </TooltipProvider>
      </QueryClientProvider>,
    );

    const stagedRow = await screen.findByRole("button", { name: "staged.ts" });
    expect(stagedRow.closest(".scm-file")?.querySelector(".rs-num")?.textContent).toBe("+14");

    const modifiedRow = screen.getByRole("button", { name: "modified.ts" }).closest(".scm-file");
    expect(modifiedRow?.querySelector(".rs-num .add")?.textContent).toBe("+8");
    expect(modifiedRow?.querySelector(".rs-num .del")?.textContent).toBe("−3");

    const removedRow = screen.getByRole("button", { name: "removed.ts" }).closest(".scm-file");
    expect(removedRow?.querySelector(".rs-num .del")?.textContent).toBe("−12");
    expect(removedRow?.querySelector(".rs-num .add")).toBeNull();

    const newRow = screen.getByRole("button", { name: "new.ts" }).closest(".scm-file");
    await waitFor(() => {
      expect(newRow?.querySelector(".rs-num")?.textContent).toBe("+27");
    });

    const panel = container.querySelector(".scm-panel");
    expect(panel?.hasAttribute("data-tree")).toBe(false);
    expect(panel?.hasAttribute("data-detailed")).toBe(false);
  });
});
