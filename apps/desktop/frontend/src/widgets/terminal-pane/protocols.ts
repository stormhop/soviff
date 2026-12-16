import { portablePath } from "../../shared/lib/local-path";
import type { IDisposable, Terminal } from "@xterm/xterm";

export type Osc133Event =
  | { kind: "prompt-start" }
  | { kind: "prompt-end" }
  | { kind: "command-start" }
  | { kind: "command-end"; exitCode?: number };

export function parseOsc7Cwd(data: string): string | null {
  const trimmed = data.trim();
  if (!trimmed.toLowerCase().startsWith("file://")) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "file:") return null;
    const decoded = decodeURIComponent(url.pathname);
    return decoded.startsWith("/") ? portablePath(decoded) : null;
  } catch {
    return null;
  }
}

export function formatXtermRgb(color: string | undefined): string | null {
  if (!color) return null;
  const trimmed = color.trim();
  let r = 0,
    g = 0,
    b = 0;
  const hex6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/i.exec(trimmed);
  if (hex6) {
    r = Number.parseInt(hex6[1], 16);
    g = Number.parseInt(hex6[2], 16);
    b = Number.parseInt(hex6[3], 16);
  } else {
    const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(trimmed);
    if (hex3) {
      r = Number.parseInt(hex3[1] + hex3[1], 16);
      g = Number.parseInt(hex3[2] + hex3[2], 16);
      b = Number.parseInt(hex3[3] + hex3[3], 16);
    } else {
      const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(trimmed);
      if (!rgb) return null;
      r = Math.min(255, Number.parseInt(rgb[1], 10));
      g = Math.min(255, Number.parseInt(rgb[2], 10));
      b = Math.min(255, Number.parseInt(rgb[3], 10));
    }
  }
  const to16 = (v: number) =>
    ((v << 8) | v).toString(16).padStart(4, "0");
  return `rgb:${to16(r)}/${to16(g)}/${to16(b)}`;
}

export function colorSchemeReply(dark: boolean): string {
  return dark ? "\x1b[?997;1n" : "\x1b[?997;2n";
}

// Tracks DECSET 2031 (color-scheme change notification subscription) across chunks.
export class ColorSchemeTracker {
  private subscribed = false;
  private tail = "";

  isSubscribed() {
    return this.subscribed;
  }

  reset() {
    this.subscribed = false;
    this.tail = "";
  }

  scan(chunk: string) {
    if (!this.tail && !chunk.includes("\x1b") && !chunk.includes("\u009b")) return;
    const text = this.tail + chunk;
    this.tail = "";
    const re = /(?:\x1b\[|\u009b)\?([0-9;]+)([hl])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const modes = m[1].split(";").map(Number);
      if (modes.includes(2031)) {
        this.subscribed = m[2] === "h";
      }
    }
    const lastIntro = Math.max(text.lastIndexOf("\x1b"), text.lastIndexOf("\u009b"));
    if (lastIntro >= 0) {
      const rem = text.slice(lastIntro);
      if (rem.length <= 32 && /^(?:\x1b(?:\[(?:\?[0-9;]*)?)?|\u009b(?:\?[0-9;]*)?)$/.test(rem)) {
        this.tail = rem;
      }
    }
  }
}

export function parseOsc133(data: string): Osc133Event | null {
  const parts = data.split(";");
  const marker = parts[0]?.trim();
  switch (marker) {
    case "A":
      return { kind: "prompt-start" };
    case "B":
      return { kind: "prompt-end" };
    case "C":
      return { kind: "command-start" };
    case "D": {
      const rawCode = parts[1]?.trim();
      const parsed = rawCode !== undefined && rawCode !== "" ? Number.parseInt(rawCode, 10) : NaN;
      return {
        kind: "command-end",
        exitCode: Number.isFinite(parsed) ? parsed : undefined,
      };
    }
    default:
      return null;
  }
}

export type ProtocolCallbacks = {
  isReplaying: () => boolean;
  isDarkTheme: () => boolean;
  allowOsc52: () => boolean;
  sendReply: (data: string) => void;
  writeClipboard: (text: string) => void;
  onCwdChange: (cwd: string) => void;
  onOsc133?: (event: Osc133Event) => void;
};

export function registerTerminalProtocols(
  term: Terminal,
  cb: ProtocolCallbacks,
): IDisposable {
  const disposables: IDisposable[] = [];

  // OSC 7: Live working directory tracking
  disposables.push(
    term.parser.registerOscHandler(7, (data) => {
      const cwd = parseOsc7Cwd(data);
      if (cwd) cb.onCwdChange(cwd);
      return true;
    }),
  );

  // OSC 10 (foreground) & OSC 11 (background) color queries
  const handleColorQuery = (code: 10 | 11, data: string) => {
    if (data.trim() !== "?") return false;
    if (cb.isReplaying()) return true;
    const theme = term.options.theme;
    const raw = code === 10 ? theme?.foreground : theme?.background;
    const formatted = formatXtermRgb(raw);
    if (formatted) {
      cb.sendReply(`\x1b]${code};${formatted}\x1b\\`);
    }
    return true;
  };
  disposables.push(
    term.parser.registerOscHandler(10, (data) => handleColorQuery(10, data)),
  );
  disposables.push(
    term.parser.registerOscHandler(11, (data) => handleColorQuery(11, data)),
  );

  // CSI ? 996 n: Color scheme query (dark/light detection by modern TUI tools)
  disposables.push(
    term.parser.registerCsiHandler({ prefix: "?", final: "n" }, (params) => {
      if (params[0] !== 996) return false;
      if (!cb.isReplaying()) {
        cb.sendReply(colorSchemeReply(cb.isDarkTheme()));
      }
      return true;
    }),
  );

  // OSC 52: Clipboard write (strictly suppressed during replay)
  disposables.push(
    term.parser.registerOscHandler(52, (data) => {
      if (cb.isReplaying() || !cb.allowOsc52()) return true;
      const sep = data.indexOf(";");
      if (sep < 0) return true;
      const encoded = data.slice(sep + 1);
      if (encoded && encoded !== "?") {
        try {
          const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
          cb.writeClipboard(new TextDecoder().decode(bytes));
        } catch {}
      }
      return true;
    }),
  );

  // OSC 133: Shell integration command markers
  disposables.push(
    term.parser.registerOscHandler(133, (data) => {
      const evt = parseOsc133(data);
      if (evt) cb.onOsc133?.(evt);
      return true;
    }),
  );

  return {
    dispose: () => {
      for (const d of disposables) {
        try {
          d.dispose();
        } catch {}
      }
    },
  };
}
