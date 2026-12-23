import type { Terminal } from "@xterm/xterm";

const IME_STALE_MS = 10_000;

export class KittyKeyboardTracker {
  private stack: number[] = [];
  private tail = "";

  flags(): number {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1] : 0;
  }

  reset() {
    this.stack = [];
    this.tail = "";
  }

  scan(chunk: string) {
    if (!this.tail && !chunk.includes("\x1b")) return;
    const text = this.tail + chunk;
    this.tail = "";

    // Full terminal reset (RIS)
    const risIdx = text.lastIndexOf("\x1bc");
    const start = risIdx >= 0 ? risIdx + 2 : 0;
    if (risIdx >= 0) this.stack = [];

    const re = /\x1b\[([><=])([0-9;]*)u/g;
    re.lastIndex = start;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const prefix = m[1];
      const params = m[2] ? m[2].split(";").map((n) => Number.parseInt(n, 10) || 0) : [];
      if (prefix === ">") {
        const flags = params[0] ?? 0;
        if (this.stack.length < 32) this.stack.push(flags);
      } else if (prefix === "<") {
        const count = Math.max(1, params[0] ?? 1);
        for (let i = 0; i < count && this.stack.length > 0; i++) {
          this.stack.pop();
        }
      } else if (prefix === "=") {
        const flags = params[0] ?? 0;
        const mode = params[1] ?? 1;
        const cur = this.flags();
        let next = flags;
        if (mode === 2) next = cur | flags;
        else if (mode === 3) next = cur & ~flags;
        if (this.stack.length === 0) this.stack.push(next);
        else this.stack[this.stack.length - 1] = next;
      }
    }

    // Retain trailing incomplete CSI prefix across chunk boundaries.
    const lastEsc = text.lastIndexOf("\x1b");
    if (lastEsc >= start) {
      const rem = text.slice(lastEsc);
      if (rem.length <= 24 && /^\x1b(?:\[(?:[><=][0-9;]*)?)?$/.test(rem)) {
        this.tail = rem;
      }
    }
  }
}

export function attachImeGuard(target: HTMLElement | null) {
  let active = false;
  let startedAt = 0;
  const isActive = () => {
    if (!active) return false;
    if (Date.now() - startedAt > IME_STALE_MS) {
      active = false;
      return false;
    }
    return true;
  };
  if (!target) {
    return { isActive, dispose: () => {} };
  }
  const onStart = () => {
    active = true;
    startedAt = Date.now();
  };
  const onUpdate = () => {
    startedAt = Date.now();
  };
  const onEnd = () => {
    active = false;
  };
  target.addEventListener("compositionstart", onStart, true);
  target.addEventListener("compositionupdate", onUpdate, true);
  target.addEventListener("compositionend", onEnd, true);
  target.addEventListener("blur", onEnd, true);
  return {
    isActive,
    dispose: () => {
      target.removeEventListener("compositionstart", onStart, true);
      target.removeEventListener("compositionupdate", onUpdate, true);
      target.removeEventListener("compositionend", onEnd, true);
      target.removeEventListener("blur", onEnd, true);
    },
  };
}

export type TerminalKeyHandlerDeps = {
  term: Terminal;
  isMac: boolean;
  isWindows?: boolean;
  isImeActive: () => boolean;
  getKittyFlags: () => number;
  getShortcutPolicy: () => string;
  getOptionAsMeta: () => boolean;
  send: (data: string) => void;
  copy: (text: string) => void;
};

export function createTerminalKeyHandler(deps: TerminalKeyHandlerDeps) {
  let copyHeld = false;
  return (event: KeyboardEvent): boolean => {
    // Let native IME composition pass straight through to xterm's composition handler.
    if (event.isComposing || event.keyCode === 229 || deps.isImeActive()) {
      return false;
    }
    if (event.type === "keyup" && (event.code === "KeyC" || event.key === "Control")) {
      copyHeld = false;
    }
    if (event.type !== "keydown") {
      return true;
    }

    if (deps.isWindows && event.ctrlKey && !event.altKey && !event.metaKey) {
      if (event.code === "KeyV") return false;
      if (event.code === "KeyC") {
        if (deps.term.hasSelection()) {
          event.preventDefault();
          copyHeld = true;
          deps.copy(deps.term.getSelection());
          deps.term.clearSelection();
          return false;
        }
        if (event.shiftKey || (event.repeat && copyHeld)) {
          event.preventDefault();
          return false;
        }
        copyHeld = false;
      }
    }

    const kittyDisambiguate = (deps.getKittyFlags() & 1) !== 0;

    // Shift+Enter: send Kitty CSI u when supported, otherwise ESC+CR (newline without submit for Claude/Codex).
    if (
      event.key === "Enter" &&
      event.shiftKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      deps.send(kittyDisambiguate ? "\x1b[13;2u" : "\x1b\r");
      return false;
    }

    // Ctrl+Enter: Kitty CSI u when enabled.
    if (
      event.key === "Enter" &&
      event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      kittyDisambiguate
    ) {
      event.preventDefault();
      deps.send("\x1b[13;5u");
      return false;
    }

    // macOS-native Cmd bindings (using event.code so Russian/non-Latin layouts work identically).
    if (deps.isMac && event.metaKey && !event.ctrlKey && !event.altKey) {
      if (!event.shiftKey) {
        if (event.code === "KeyC") {
          if (deps.term.hasSelection()) {
            event.preventDefault();
            deps.copy(deps.term.getSelection());
            deps.term.clearSelection();
          }
          return false;
        }
        if (event.code === "KeyV" || event.code === "KeyF") {
          return false;
        }
        if (event.code === "KeyK" && deps.getShortcutPolicy() === "terminal-first") {
          event.preventDefault();
          deps.term.clear();
          return false;
        }
        if (event.key === "Backspace") {
          event.preventDefault();
          deps.send("\x15");
          return false;
        }
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          deps.send("\x01");
          return false;
        }
        if (event.key === "ArrowRight") {
          event.preventDefault();
          deps.send("\x05");
          return false;
        }
      }
      if (deps.getShortcutPolicy() === "soviff-first") {
        return false;
      }
    }

    // macOS Option+Arrow word jumping when Option-as-Alt is enabled.
    if (
      deps.isMac &&
      deps.getOptionAsMeta() &&
      event.altKey &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey
    ) {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        deps.send("\x1bb");
        return false;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        deps.send("\x1bf");
        return false;
      }
    }

    return true;
  };
}
