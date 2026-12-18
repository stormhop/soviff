import {
  MouseWheelClassifier,
  type WheelClassifier,
} from "monaco-editor/esm/vs/base/browser/ui/scrollbar/scrollableElement.js";

export const WHEEL_STREAM_GAP_MS = 100;
export const WHEEL_NOTCH_MIN_DELTA = 1;

export function isWebKitWithoutChrome(userAgent = typeof navigator !== "undefined" ? navigator.userAgent : ""): boolean {
  return /AppleWebKit/i.test(userAgent) && !/Chrome|Chromium|Edg/i.test(userAgent);
}

export class WebKitWheelClassifier implements WheelClassifier {
  private last = -Infinity;
  private physical = false;

  accept(timestamp: number, deltaX: number, deltaY: number, pixelMode = false): void {
    const delta = Math.max(Math.abs(deltaX), Math.abs(deltaY));
    if (!delta) return;
    const notch = !(deltaX && deltaY) && delta >= WHEEL_NOTCH_MIN_DELTA && (!pixelMode || Number.isInteger(delta));
    this.physical = notch && (this.physical || timestamp - this.last > WHEEL_STREAM_GAP_MS);
    this.last = timestamp;
  }

  acceptStandardWheelEvent(event: { deltaX: number; deltaY: number; browserEvent?: WheelEvent | null }): void {
    this.accept(
      event.browserEvent?.timeStamp ?? performance.now(),
      event.deltaX,
      event.deltaY,
      event.browserEvent?.deltaMode === WheelEvent.DOM_DELTA_PIXEL,
    );
  }

  isPhysicalMouseWheel(): boolean {
    return this.physical;
  }
}

export function installWebKitWheelClassifier(
  target: { INSTANCE: WheelClassifier } = MouseWheelClassifier,
  userAgent?: string,
): boolean {
  if (!isWebKitWithoutChrome(userAgent) || target.INSTANCE instanceof WebKitWheelClassifier) {
    return false;
  }
  target.INSTANCE = new WebKitWheelClassifier();
  return true;
}
