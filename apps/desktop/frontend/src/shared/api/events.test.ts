// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import * as generated from "../../entities/session/model/generated";
import type { Event } from "../../entities/session/model/generated";
import { subscribeEvents } from "./events";

const streams: EventTarget[] = [];

class FakeEventSource extends EventTarget {
  constructor() {
    super();
    streams.push(this);
  }
  close() {}
}

afterEach(() => {
  streams.length = 0;
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it("delivers every server event type to the app", () => {
  vi.stubGlobal("EventSource", FakeEventSource);
  const received: Event[] = [];
  const unsubscribe = subscribeEvents({ onEvent: (event) => received.push(event) });
  const types = Object.entries(generated)
    .filter(([name, value]) => name.startsWith("Event") && typeof value === "string")
    .map(([, value]) => value as string);
  expect(types).toContain("prompt.suggestion");
  for (const type of types) {
    streams[0].dispatchEvent(new MessageEvent(type, { data: JSON.stringify({ type, seq: 0 }) }));
  }
  unsubscribe();
  expect(received.map((event) => event.type)).toEqual(types);
});
