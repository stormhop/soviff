// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatRow } from "./lib/chat-rows";

vi.mock("../../../entities/session/model/threads-store", () => ({
  loadChatPages: vi.fn(),
}));
vi.mock("../../../shared/api/client", () => ({
  api: vi.fn(() => Promise.resolve([])),
}));

import { TooltipProvider } from "../../../shared/ui/tooltip";
import { NativeChatTranscriptViewport } from "./NativeChatTranscriptViewport";

const observers: { callback: ResizeObserverCallback; targets: Element[] }[] =
  [];

class FakeResizeObserver {
  targets: Element[] = [];
  constructor(public callback: ResizeObserverCallback) {
    observers.push(this);
  }
  observe(target: Element) {
    this.targets.push(target);
  }
  unobserve() {}
  disconnect() {}
}

function rows(count: number): ChatRow[] {
  return Array.from({ length: count }, (_, i) => ({
    key: `r-${i}`,
    kind: i % 2 ? "assistant" : "user",
    text: `Row ${i}`,
  }));
}

describe("NativeChatTranscriptViewport", () => {
  let height = 0;

  beforeEach(() => {
    observers.length = 0;
    height = 600;
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn(() => 1),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(
      () => height,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps an opened chat pinned to the bottom in the same frame its content grows", () => {
    const view = render(
      <TooltipProvider>
        <NativeChatTranscriptViewport
          threadId="thread-bottom"
          rows={rows(6)}
          running={false}
          render={(i) => <div>Row {i}</div>}
        />
      </TooltipProvider>,
    );
    const scroller = view.container.querySelector<HTMLElement>(
      "[data-native-chat-scroll]",
    )!;
    expect(scroller.scrollTop).toBe(600);

    height = 900;
    act(() => {
      for (const o of observers.filter((o) => o.targets.includes(scroller)))
        o.callback([], o as unknown as ResizeObserver);
    });

    expect(scroller.scrollTop).toBe(900);
  });

  it("follows new rows and virtual size corrections before a resize notification", () => {
    const chat = (count: number) => (
      <TooltipProvider>
        <NativeChatTranscriptViewport
          threadId="streaming-split"
          rows={rows(count)}
          running
          render={(i) => <div>Row {i}</div>}
        />
      </TooltipProvider>
    );
    const view = render(chat(8));
    const el = view.container.querySelector<HTMLElement>("[data-native-chat-scroll]")!;
    height = 920;
    view.rerender(chat(9));
    expect(el.scrollTop).toBe(920);
    el.scrollTop = 665;
    act(() => el.dispatchEvent(new Event("scroll")));
    const frame = vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0];
    act(() => frame(0));
    expect(el.scrollTop).toBe(920);
    expect(view.container.querySelector('[data-native-chat-jump-latest][data-shown="true"]')).toBeNull();

    el.scrollTop = 450;
    act(() => el.dispatchEvent(new Event("scroll")));
    const duringWheel = vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0];
    act(() => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
      duringWheel(16);
    });
    height = 1250;
    view.rerender(chat(10));
    expect(el.scrollTop).toBe(450);
    expect(view.container.querySelector('[data-native-chat-jump-latest][data-shown="true"]')).toBeTruthy();
    el.scrollTop = 1050;
    act(() => el.dispatchEvent(new Event("scroll")));
    height = 1630;
    view.rerender(chat(11));
    expect(el.scrollTop).toBe(1630);
  });

  it("does not rearm on a previous bottom scroll event delivered after a wheel up", () => {
    const view = render(
      <TooltipProvider>
        <NativeChatTranscriptViewport
          threadId="async-scroll"
          rows={rows(6)}
          running
          render={(i) => <div>Row {i}</div>}
        />
      </TooltipProvider>,
    );
    const el = view.container.querySelector<HTMLElement>("[data-native-chat-scroll]")!;
    act(() => {
      el.scrollTop = 400;
      el.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
      el.dispatchEvent(new Event("scroll"));
    });
    height = 1200;
    act(() => {
      for (const o of observers.filter((o) => o.targets.includes(el)))
        o.callback([], o as unknown as ResizeObserver);
    });
    expect(el.scrollTop).toBe(400);
    expect(view.container.querySelector('[data-native-chat-jump-latest][data-shown="true"]')).toBeTruthy();
  });

  it("keeps following when layout temporarily lowers scrollTop during a resize", () => {
    const view = render(
      <TooltipProvider>
        <NativeChatTranscriptViewport
          threadId="thread-follow-resize"
          rows={rows(6)}
          running={true}
          render={(i) => <div>Row {i}</div>}
        />
      </TooltipProvider>,
    );
    const scroller = view.container.querySelector<HTMLElement>(
      "[data-native-chat-scroll]",
    )!;
    expect(scroller.scrollTop).toBe(600);
    scroller.scrollTop = 500;
    act(() => scroller.dispatchEvent(new Event("scroll")));
    height = 900;
    act(() => {
      for (const observer of observers.filter((entry) =>
        entry.targets.includes(scroller),
      ))
        observer.callback([], observer as unknown as ResizeObserver);
    });
    expect(scroller.scrollTop).toBe(900);
  });

  it("preserves a reader's position during layout changes and follows after a sent user turn", () => {
    const view = render(
      <TooltipProvider>
        <NativeChatTranscriptViewport
          threadId="thread-reader-follow"
          rows={rows(6)}
          running={true}
          render={(i) => <div>Row {i}</div>}
        />
      </TooltipProvider>,
    );
    const scroller = view.container.querySelector<HTMLElement>(
      "[data-native-chat-scroll]",
    )!;
    height = 1200;
    act(() => {
      scroller.dispatchEvent(
        new WheelEvent("wheel", { deltaY: -120, bubbles: true }),
      );
      scroller.scrollTop = 400;
      scroller.dispatchEvent(new Event("scroll"));
    });
    height = 1400;
    act(() => {
      for (const observer of observers.filter((entry) =>
        entry.targets.includes(scroller),
      ))
        observer.callback([], observer as unknown as ResizeObserver);
    });
    expect(scroller.scrollTop).toBe(400);
    view.rerender(
      <TooltipProvider>
        <NativeChatTranscriptViewport
          threadId="thread-reader-follow"
          rows={rows(7)}
          running={true}
          followLatestKey="user-turn-2"
          render={(i) => <div>Row {i}</div>}
        />
      </TooltipProvider>,
    );
    expect(scroller.scrollTop).toBe(1400);
  });

  it("keeps the reading position on remount after a previous send", () => {
    const chat = () => (
      <TooltipProvider>
        <NativeChatTranscriptViewport
          threadId="thread-reader-remount"
          followLatestKey="existing-turn"
          rows={rows(10)}
          running={false}
          render={(i) => <div>Row {i}</div>}
        />
      </TooltipProvider>
    );
    height = 1200;
    const first = render(chat());
    const scroller = first.container.querySelector<HTMLElement>("[data-native-chat-scroll]")!;
    act(() => {
      scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
      scroller.scrollTop = 320;
      scroller.dispatchEvent(new Event("scroll"));
    });
    first.unmount();
    const second = render(chat());
    expect(second.container.querySelector<HTMLElement>("[data-native-chat-scroll]")!.scrollTop).toBe(320);
  });

  it("resizes the last prompt runway in the same frame the reply grows", () => {
    let spacerTop = 250;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const top = this.hasAttribute("data-native-chat-runway")
          ? spacerTop
          : this.getAttribute("data-index") === "4"
            ? 100
            : 0;
        return {
          top,
          bottom: top,
          left: 0,
          right: 0,
          width: 0,
          height: 0,
          x: 0,
          y: top,
          toJSON() {},
        } as DOMRect;
      },
    );
    const view = render(
      <TooltipProvider>
        <NativeChatTranscriptViewport
          threadId="thread-runway"
          rows={rows(6)}
          running={false}
          render={(i) => <div>Row {i}</div>}
        />
      </TooltipProvider>,
    );
    const scroller = view.container.querySelector<HTMLElement>(
      "[data-native-chat-scroll]",
    )!;
    const spacer = view.container.querySelector<HTMLElement>(
      "[data-native-chat-runway]",
    )!;
    expect(spacer.style.height).toBe("50px");

    spacerTop = 280;
    height = 700;
    act(() => {
      for (const o of observers.filter((o) => o.targets.includes(scroller)))
        o.callback([], o as unknown as ResizeObserver);
    });

    expect(spacer.style.height).toBe("20px");
    expect(scroller.scrollTop).toBe(700);
  });
});
