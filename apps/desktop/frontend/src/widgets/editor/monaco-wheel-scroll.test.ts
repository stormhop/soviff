// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MouseWheelClassifier } from "monaco-editor/esm/vs/base/browser/ui/scrollbar/scrollableElement.js";
import {
  WebKitWheelClassifier,
  installWebKitWheelClassifier,
  isWebKitWithoutChrome,
} from "./monaco-wheel-scroll";

const webkit = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const electron =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Electron/34.0.0 Safari/537.36";

function feed(classifier: WebKitWheelClassifier, events: [number, number][]) {
  return events.map(([timestamp, deltaY]) => {
    classifier.accept(timestamp, 0, deltaY);
    return classifier.isPhysicalMouseWheel();
  });
}

describe("monaco-wheel-scroll", () => {
  it("detects WebKit and excludes Chromium", () => {
    expect(isWebKitWithoutChrome(webkit)).toBe(true);
    expect(isWebKitWithoutChrome(webkit + " Version/18.0 Safari/605.1.15")).toBe(true);
    expect(isWebKitWithoutChrome(electron)).toBe(false);
  });

  it("keeps a whole trackpad gesture on direct scrolling even when WebKit deltas land on whole lines", () => {
    const classifier = new WebKitWheelClassifier();
    const gesture: [number, number][] = [];
    for (let i = 0; i < 60; i++) gesture.push([1000 + i * 8, -(0.05 + i * 0.05)]);
    gesture.push([1480, -1], [1488, -2], [1496, -3], [1504, -2], [1512, -1]);
    expect(feed(classifier, gesture).every((physical) => !physical)).toBe(true);
  });

  it("keeps momentum after a gesture on direct scrolling when frames arrive late", () => {
    const classifier = new WebKitWheelClassifier();
    const results = feed(classifier, [
      [0, -0.05],
      [16, -0.5],
      [40, -2],
      [70, -2],
      [100, -1],
    ]);
    expect(results).toEqual([false, false, false, false, false]);
  });

  it("keeps trackpad mode across short pauses between momentum events", () => {
    const classifier = new WebKitWheelClassifier();
    expect(feed(classifier, [[0, -0.5], [8, -1.5], [70, -2], [92, -1]])).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(feed(classifier, [[192, -1], [300, -1]])).toEqual([false, true]);
  });

  it("smooths mouse wheel notches, including a fast spin", () => {
    const classifier = new WebKitWheelClassifier();
    expect(feed(classifier, [[0, -1], [80, -2], [160, -3]])).toEqual([true, true, true]);
    expect(feed(classifier, [[400, -1.2], [412, -1], [424, -2], [436, -3]])).toEqual([true, true, true, true]);
  });

  it("recognizes fast pixel gestures and keeps direct scrolling through a reversal", () => {
    const classifier = new WebKitWheelClassifier();
    const pixel = (timeStamp: number, x: number, y: number) => {
      const browserEvent = new WheelEvent("wheel", { deltaX: x, deltaY: y });
      Object.defineProperty(browserEvent, "timeStamp", { value: timeStamp });
      classifier.acceptStandardWheelEvent({ deltaX: -x / 40, deltaY: -y / 40, browserEvent });
      return classifier.isPhysicalMouseWheel();
    };
    expect([pixel(0, 0, 53), pixel(16, 0, 80), pixel(32, 0, -40)]).toEqual([false, false, false]);
    expect([pixel(200, 64, 0), pixel(216, 40, 0)]).toEqual([false, false]);
    expect([pixel(400, 0, 40), pixel(416, 0, 77), pixel(432, 0, 120)]).toEqual([true, false, false]);
    expect([pixel(600, 0, 40), pixel(680, 0, 80), pixel(760, 0, 120)]).toEqual([true, true, true]);
    expect(pixel(776, 40, 80)).toBe(false);
  });

  it("starts a new decision after a pause", () => {
    const classifier = new WebKitWheelClassifier();
    feed(classifier, [[0, -1], [10, -2]]);
    expect(feed(classifier, [[200, -0.05], [208, -1]])).toEqual([false, false]);
    expect(feed(classifier, [[600, -1]])).toEqual([true]);
    classifier.accept(900, 0.5, -1);
    expect(classifier.isPhysicalMouseWheel()).toBe(false);
  });

  it("replaces Monaco's shared classifier only on WebKit and only once", () => {
    const original = MouseWheelClassifier.INSTANCE;
    const target = { INSTANCE: original };
    expect(installWebKitWheelClassifier(target, electron)).toBe(false);
    expect(target.INSTANCE).toBe(original);
    expect(installWebKitWheelClassifier(target, webkit)).toBe(true);
    const installed = target.INSTANCE;
    expect(installed).toBeInstanceOf(WebKitWheelClassifier);
    expect(installWebKitWheelClassifier(target, webkit)).toBe(false);
    expect(target.INSTANCE).toBe(installed);
  });
});
