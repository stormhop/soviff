import { describe, expect, it } from "vitest";
import { nextStreamCursor } from "./smooth-stream";
import { startScreenTransition } from "./view-transition";

describe("smooth stream cursor", () => {
  it("advances smoothly toward target and clamps cleanly", () => {
    let cursor = 0;
    const steps: number[] = [];
    while (cursor < 40) {
      cursor = nextStreamCursor(cursor, 40);
      steps.push(cursor);
    }
    expect(steps.length).toBeGreaterThan(3);
    expect(steps[steps.length - 1]).toBe(40);
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    }
  });

  it("returns target immediately when already caught up", () => {
    expect(nextStreamCursor(10, 10)).toBe(10);
    expect(nextStreamCursor(12, 10)).toBe(10);
  });
});

describe("screen view transitions", () => {
  it("executes update immediately when document is unavailable", () => {
    let called = 0;
    startScreenTransition(() => {
      called += 1;
    }, "forward");
    expect(called).toBe(1);
  });
});
