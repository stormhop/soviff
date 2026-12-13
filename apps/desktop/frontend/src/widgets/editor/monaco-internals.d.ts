declare module "monaco-editor/esm/vs/editor/common/diff/defaultLinesDiffComputer/defaultLinesDiffComputer.js" {
  type LineRange = { startLineNumber: number; endLineNumberExclusive: number };
  export class DefaultLinesDiffComputer {
    computeDiff(
      original: string[],
      modified: string[],
      options: { maxComputationTimeMs: number; ignoreTrimWhitespace: boolean; computeMoves: boolean },
    ): { changes: { original: LineRange; modified: LineRange }[]; hitTimeout: boolean };
  }
}

declare module "monaco-editor/esm/vs/platform/clipboard/browser/clipboardService.js" {
  export class BrowserClipboardService {
    installWebKitWriteTextWorkaround(): void;
    clearResourcesState(): void;
    writeText(text: string, type?: string): Promise<void>;
  }
}

declare module "monaco-editor/esm/vs/base/common/async.js" {
  export class Delayer {
    completionPromise: Promise<unknown> | null;
    cancel(): void;
  }
}

declare module "monaco-editor/esm/vs/base/browser/ui/hover/hoverDelegateFactory.js" {
  export function setHoverDelegateFactory(
    factory: (placement: "mouse" | "element", instantHover: boolean) => { dispose(): void },
  ): void;
}

declare module "monaco-editor/esm/vs/platform/hover/browser/hover.js" {
  export class WorkbenchHoverDelegate {
    constructor(placement: "mouse" | "element", options: { instantHover: boolean }, overrides: object);
    dispose(): void;
  }
}

declare module "monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js" {
  export const StandaloneServices: {
    initialize(overrides: object): {
      createInstance<T, Args extends unknown[]>(ctor: new (...args: Args) => T, ...args: Args): T;
    };
  };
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
