import { expect, it } from "vitest";
import { glideStep } from "./follow-glide";

it("keeps a table reflow from moving the transcript by more than one line per frame", () => {
  let distance = 127;
  for (let frame = 0; frame < 60 && distance > 0; frame++) {
    const step = glideStep(distance, frame === 0 ? 32 : 16.7);
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThanOrEqual(16);
    distance -= step;
  }
  expect(distance).toBe(0);
});

it("covers a new table row in small steps without overshooting", () => {
  let left = 60;
  let largest = 0;
  let frames = 0;
  while (left > 0 && frames < 200) {
    const step = glideStep(left, 16.7);
    largest = Math.max(largest, step);
    left -= step;
    frames++;
  }
  expect(left).toBe(0);
  expect(largest).toBeLessThan(12);
  expect(frames).toBeLessThan(60);
});
