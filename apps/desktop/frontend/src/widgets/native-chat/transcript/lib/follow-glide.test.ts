import { expect, it } from "vitest";
import { glideStep } from "./follow-glide";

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
