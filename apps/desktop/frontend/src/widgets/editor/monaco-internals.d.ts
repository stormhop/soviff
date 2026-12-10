declare module "monaco-editor/esm/vs/base/common/async.js" {
  export class Delayer {
    completionPromise: Promise<unknown> | null;
    cancel(): void;
  }
}

declare module "monaco-editor/esm/vs/base/browser/ui/scrollbar/scrollableElement.js" {
  export interface WheelClassifier {
    isPhysicalMouseWheel(): boolean;
    accept(timestamp: number, deltaX: number, deltaY: number): void;
    acceptStandardWheelEvent(event: { deltaX: number; deltaY: number }): void;
  }
  export class MouseWheelClassifier implements WheelClassifier {
    static INSTANCE: WheelClassifier;
    isPhysicalMouseWheel(): boolean;
    accept(timestamp: number, deltaX: number, deltaY: number): void;
    acceptStandardWheelEvent(event: { deltaX: number; deltaY: number }): void;
  }
}
