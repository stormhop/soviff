// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Workspace } from "../../../entities/workspace/model/generated-workspace";
import type { Row } from "../model/sidebar-rows";
import type { ProjectlessSidebarItem } from "./ProjectlessHistory";
import { SidebarViewport, type ViewRow } from "./SidebarViewport";

function projectRow(id: string, displayName: string): Row {
  return {
    type: "project",
    key: id,
    count: 2,
    project: {
      id,
      displayName,
      path: "/" + id,
      kind: "git",
      sortOrder: 0,
      addedAt: "2026-01-01T00:00:00Z",
    } as Project,
  };
}

function workspaceRow(id: string, projectId: string): Row {
  return {
    type: "workspace",
    key: id,
    depth: 0,
    childCount: 0,
    threads: [],
    workspace: {
      id,
      projectId,
      displayName: id,
      path: "/" + projectId + "/" + id,
      kind: "git",
      branch: "main",
      isMain: false,
      isArchived: false,
      isSleeping: false,
      isUnread: false,
      isPinned: false,
      isMuted: false,
      added: 0,
      deleted: 0,
      comment: "",
      status: "idle",
      lastActivityAt: "2026-01-01T00:00:00Z",
      createdAt: "2026-01-01T00:00:00Z",
    } as Workspace,
  };
}

describe("SidebarViewport", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(800);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps the last passed project sticky at the top during scroll", () => {
    const rows: Row[] = [
      projectRow("p-kurlo", "kurlo"),
      workspaceRow("w-1", "p-kurlo"),
      workspaceRow("w-2", "p-kurlo"),
      projectRow("p-soviff", "soviff"),
      workspaceRow("w-3", "p-soviff"),
      workspaceRow("w-4", "p-soviff"),
    ];
    const offsets: Record<string, number> = {
      "p-kurlo": 0,
      "w-1": 36,
      "w-2": 68,
      "p-soviff": 100,
      "w-3": 136,
      "w-4": 168,
    };
    let scrollTop = 0;

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("ws-scroll")) {
        return { top: 40, bottom: 240, height: 200, left: 0, right: 260, width: 260, x: 0, y: 40, toJSON() {} } as DOMRect;
      }
      const key = this.getAttribute("data-row");
      if (key && key in offsets) {
        const naturalTop = offsets[key] - scrollTop;
        const visualTop = this.classList.contains("ws-sticky") ? Math.max(0, naturalTop) : naturalTop;
        const height = key.startsWith("p-") ? 36 : 32;
        return {
          top: 40 + visualTop,
          bottom: 40 + visualTop + height,
          height,
          left: 0,
          right: 260,
          width: 260,
          x: 0,
          y: 40 + visualTop,
          toJSON() {},
        } as DOMRect;
      }
      return { top: 0, bottom: 0, height: 0, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON() {} } as DOMRect;
    });

    const view = render(
      <SidebarViewport
        rows={rows}
        focus={{ id: "" }}
        render={(row) => <div>{row.key}</div>}
      />,
    );
    const scroller = view.container.querySelector<HTMLElement>(".ws-scroll")!;
    const stickyKeys = () =>
      Array.from(view.container.querySelectorAll<HTMLElement>(".ws-sticky")).map((el) => el.dataset.row);

    expect(stickyKeys()).toEqual(["p-kurlo"]);

    scrollTop = 80;
    scroller.scrollTop = scrollTop;
    fireEvent.scroll(scroller);
    expect(stickyKeys()).toEqual(["p-kurlo"]);

    scrollTop = 100;
    scroller.scrollTop = scrollTop;
    fireEvent.scroll(scroller);
    expect(stickyKeys()).toEqual(["p-soviff"]);

    scrollTop = 140;
    scroller.scrollTop = scrollTop;
    fireEvent.scroll(scroller);
    expect(stickyKeys()).toEqual(["p-soviff"]);

    scrollTop = 80;
    scroller.scrollTop = scrollTop;
    fireEvent.scroll(scroller);
    expect(stickyKeys()).toEqual(["p-kurlo"]);
  });

  it("pins the active project header in virtualized mode", () => {
    const rows: Row[] = [];
    for (let p = 0; p < 12; p++) {
      const pid = "p-" + p;
      rows.push(projectRow(pid, "Project " + p));
      for (let w = 0; w < 5; w++) {
        rows.push(workspaceRow("w-" + p + "-" + w, pid));
      }
    }

    const view = render(
      <SidebarViewport
        rows={rows}
        focus={{ id: "" }}
        render={(row) => <div>{row.key}</div>}
      />,
    );
    const pinned = Array.from(view.container.querySelectorAll<HTMLElement>("[data-sticky-section]"));
    expect(pinned.map((el) => el.dataset.row)).toEqual(["p-0"]);
    expect(pinned[0].classList.contains("ws-sticky")).toBe(true);
  });

  it("virtualizes a mixed list and focuses task and projectless rows by their keys", () => {
    const rows: ViewRow[] = [
      { type: "waiting", key: "waiting", chats: [] },
      { type: "task-heading", key: "tasks-heading", count: 1 },
      {
        type: "task",
        key: "task:task-last",
        row: {
          task: { id: "task-last", displayName: "Last task" } as Project,
          members: [],
          state: "idle",
          progress: "",
        },
      },
      { type: "projects-heading", key: "projects-heading", count: 301 },
      ...Array.from({ length: 301 }, (_, index) => ({
        type: "project-row" as const,
        key: "project-row:p-" + index,
        row: projectRow("p-" + index, "Project " + index),
      })),
      { type: "chats-heading", key: "chats-heading", count: 1 },
      {
        type: "projectless",
        key: "projectless:chat-last",
        item: {
          chat: { id: "chat-last", title: "Last chat", updatedAt: "2027-01-01T10:00:00Z" },
          date: new Date("2027-01-01T10:00:00Z"),
          header: "",
        } as ProjectlessSidebarItem,
      },
    ];
    const renderRow = (row: ViewRow) => {
      if (row.type === "task") return <div className="ws-task-row"><button type="button">{row.row.task.displayName}</button></div>;
      if (row.type === "projectless") return <div className="projectless-row"><button type="button">{row.item.chat.title}</button></div>;
      return <div>{row.key}</div>;
    };
    const scrollToDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
    const scrollTo = vi.fn(function (this: HTMLElement, options: ScrollToOptions) {
      if (typeof options.top === "number") this.scrollTop = options.top;
    });
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: scrollTo });
    try {
      const view = render(
        <SidebarViewport
          rows={rows}
          selectedKey="projectless:chat-last"
          focus={{ id: "task:task-last" }}
          render={renderRow}
        />,
      );

      expect(view.container.querySelector('[data-row="task:task-last"] button')).toBe(document.activeElement);
      expect(view.container.querySelectorAll("[data-index]").length).toBeLessThan(rows.length);
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: expect.any(Number) }));
      expect(scrollTo.mock.calls.some(([options]) => Number(options.top) > 0)).toBe(true);

      view.rerender(
        <SidebarViewport rows={rows} focus={{ id: "projectless:chat-last" }} render={renderRow} />,
      );

      expect(view.container.querySelector('[data-row="projectless:chat-last"] button')).toBe(document.activeElement);
    } finally {
      if (scrollToDescriptor) Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollToDescriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
    }
  });
});
