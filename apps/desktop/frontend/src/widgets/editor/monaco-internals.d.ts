declare module "monaco-editor/esm/vs/base/common/async.js" {
  export class Delayer {
    completionPromise: Promise<unknown> | null;
    cancel(): void;
  }
}
