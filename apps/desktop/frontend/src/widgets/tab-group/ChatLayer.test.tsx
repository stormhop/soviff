// @vitest-environment jsdom
import { Activity } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import type { Thread } from "../../entities/session/model/types";
import { ChatLayer } from "./ChatLayer";

const initial = useThreadsStore.getState();
afterEach(() => {
  cleanup();
  useThreadsStore.setState(initial, true);
});

function status(value: string) {
  act(() => useThreadsStore.setState({ threadsById: { chat: { id: "chat", status: value } as Thread } }));
}

it("keeps an idle chat laid out off screen and hides it once it runs", async () => {
  status("completed");
  const chat = vi.fn((_id: string, visible: boolean, focused: boolean) => <p>{visible + " " + focused}</p>);
  const view = (selected: boolean, open = true) => (
    <Activity mode={open ? "visible" : "hidden"}>
      <ChatLayer threadId="chat" selected={selected} focused warm={false} render={chat} />
    </Activity>
  );
  const { container, rerender } = render(view(true));
  const layer = container.querySelector<HTMLElement>(".chat-layer")!;
  expect(layer.textContent).toBe("true true");

  rerender(view(false));
  expect(layer.dataset.parked).toBe("true");
  expect(layer.style.display).toBe("");
  await vi.waitFor(() => expect(layer.textContent).toBe("false false"));
  expect(layer.inert).toBe(true);

  rerender(view(true));
  expect(layer.dataset.parked).toBeUndefined();
  await vi.waitFor(() => expect(layer.textContent).toBe("true true"));
  expect(layer.inert).toBe(false);

  rerender(view(false));
  status("running");
  expect(layer.style.display).toBe("none");
  status("completed");
  expect(layer.style.display).toBe("none");

  rerender(view(true));
  rerender(view(false));
  expect(layer.style.display).toBe("");
  rerender(view(false, false));
  await act(async () => {});
  rerender(view(false, true));
  expect(layer.style.display).toBe("none");
});
