import { prefersReducedMotion } from "../../../../shared/lib/smooth-stream";

const SETTLE_MS = 95;
const MIN_SPEED = 0.06;
const MAX_FRAME_MS = 20;
const MAX_STEP_PX = 16;

export function glideAllowed() {
  return typeof window.matchMedia === "function" && !prefersReducedMotion();
}

export function glideStep(distance: number, elapsed: number) {
  const time = Math.min(MAX_FRAME_MS, Math.max(1, elapsed));
  return Math.min(distance, MAX_STEP_PX, Math.max(MIN_SPEED * time, distance * (1 - Math.exp(-time / SETTLE_MS))));
}
