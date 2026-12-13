import type { BrowserClipboardService } from "monaco-editor/esm/vs/platform/clipboard/browser/clipboardService.js";
import { copyText } from "../../shared/lib/clipboard";

export function installNativeClipboard(this: BrowserClipboardService) {
  const write = this.writeText.bind(this);
  this.writeText = (text, type) => {
    if (type) return write(text, type);
    this.clearResourcesState();
    return copyText(text);
  };
}
