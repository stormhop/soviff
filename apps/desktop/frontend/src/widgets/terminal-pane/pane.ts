import { applyTerminalAppearance } from "./appearance";
import {
  attachImeGuard,
  createTerminalKeyHandler,
  KittyKeyboardTracker,
} from "./keyboard";
import {
  colorSchemeReply,
  ColorSchemeTracker,
  registerTerminalProtocols,
  type Osc133Event,
} from "./protocols";
import { isResizeHeld, onResizeHoldEnd } from "../../shared/lib/resize-hold";
import { safeFit } from "./resize";
import { terminalTransport } from "./transport";
import { onTerminalFontsLoaded, webglPool } from "./webgl-pool";
import { osPlatform } from "../../app/platform";
import { Terminal, type IMarker } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { SerializeAddon } from "@xterm/addon-serialize";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { ImageAddon } from "@xterm/addon-image";
import { LigaturesAddon } from "@xterm/addon-ligatures";
import { copyText } from "../../shared/lib/clipboard";
import { msg } from "../../shared/i18n/use-translate";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import "@xterm/xterm/css/xterm.css";

import { activateLink, webActions, type LinkMenu } from "../../shared/ui/LinkActionsMenu";

const HIBERNATE_RECLAIM_MS = 5 * 60_000;
const MAX_LIVE_PANES = 12;
const MAX_SNAPSHOT_ROWS = 20_000;
const MAX_COMMAND_MARKERS = 200;

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
const utf8Encoder = new TextEncoder();

const panes = new Map<string, Pane>();
const prefs = () => useSettingsStore.getState().settings;

if (typeof window !== "undefined") {
  window.addEventListener("pty.cleared", () => {
    for (const id of panes.keys()) disposePane(id);
  });
  window.addEventListener("pagehide", () => {
    for (const pane of panes.values()) {
      pane.persistSnapshot();
    }
  });
}

function isTerminalDarkTheme(): boolean {
  const s = prefs();
  return (
    s.terminalTheme === "dark" ||
    (s.terminalTheme === "match" &&
      document.documentElement.classList.contains("dark"))
  );
}

export function getPane(id: string, workspaceId: string) {
  let pane = panes.get(id);
  if (!pane) {
    if (panes.size >= MAX_LIVE_PANES) {
      for (const candidate of panes.values()) {
        if (!candidate.isVisible()) {
          candidate.persistSnapshot();
          disposePane(candidate.id);
          break;
        }
      }
    }
    pane = new Pane(id, workspaceId);
    panes.set(id, pane);
  }
  return pane;
}
export function disposePane(id: string) {
  panes.get(id)?.dispose();
  panes.delete(id);
}

class Pane {
  term = new Terminal({ allowProposedApi: true });
  host = document.createElement("div");
  fit = new FitAddon();
  search = new SearchAddon();
  running = true;
  status = "";
  cwd?: string;
  lastExitCode?: number;
  exitCode?: number;
  notify = () => {};
  showLinkMenu = (_menu: LinkMenu) => {};
  private mounted = false;
  private connected = false;
  private visible = true;
  private replaying = false;
  private replayEnd = 0;
  private offset = 0;
  renderedOffset = 0;
  private lastCols = 0;
  private lastRows = 0;
  private lastDarkTheme: boolean;
  private ligatures?: LigaturesAddon;
  private images?: ImageAddon;
  private serializeAddon?: SerializeAddon;
  private disposed = false;
  private reclaim?: ReturnType<typeof setTimeout>;
  private requestFit = () => {};
  private kitty = new KittyKeyboardTracker();
  private colorScheme = new ColorSchemeTracker();
  private imeGuard = { isActive: () => false, dispose: () => {} };
  private protocolDisposable?: { dispose: () => void };
  private commandMarkers: IMarker[] = [];

  constructor(
    readonly id: string,
    _workspaceId: string,
  ) {
    this.host.className = "terminal-grid";
    this.lastDarkTheme = isTerminalDarkTheme();
    for (const addon of [
      this.fit,
      this.search,
      new Unicode11Addon(),
      new WebLinksAddon(
        (event, url) => activateLink(event, this.term.textarea || this.host, webActions(url), this.showLinkMenu),
      ),
    ])
      this.term.loadAddon(addon);
    this.term.unicode.activeVersion = "11";
    this.term.onData((data) => this.send(data));
    this.term.onSelectionChange(() => {
      if (prefs().terminalCopySelect && this.term.hasSelection())
        void copyText(this.term.getSelection())
          .catch((e) => this.message(String(e)));
    });
    this.term.attachCustomKeyEventHandler(
      createTerminalKeyHandler({
        term: this.term,
        isMac: osPlatform === "mac",
        isWindows: osPlatform === "win",
        isImeActive: () => this.imeGuard.isActive(),
        getKittyFlags: () => this.kitty.flags(),
        getShortcutPolicy: () => prefs().terminalShortcutPolicy,
        getOptionAsMeta: () => prefs().terminalOptionAlt,
        send: (data) => this.send(data),
        copy: (text) =>
          void copyText(text).catch((e) => this.message(String(e))),
      }),
    );
    this.protocolDisposable = registerTerminalProtocols(this.term, {
      isReplaying: () => this.replaying,
      isDarkTheme: isTerminalDarkTheme,
      allowOsc52: () => prefs().terminalClipboard,
      sendReply: (data) => this.send(data),
      writeClipboard: (text) =>
        void copyText(text).catch((e) => this.message(String(e))),
      onCwdChange: (cwd) => {
        this.cwd = cwd;
      },
      onOsc133: (event) => this.handleOsc133(event),
    });
  }

  private handleOsc133(event: Osc133Event) {
    if (event.kind === "prompt-start") {
      try {
        const marker = this.term.registerMarker(0);
        if (marker) {
          this.commandMarkers.push(marker);
          while (this.commandMarkers.length > MAX_COMMAND_MARKERS) {
            this.commandMarkers.shift()?.dispose();
          }
        }
      } catch {}
    } else if (event.kind === "command-end" && event.exitCode !== undefined) {
      this.lastExitCode = event.exitCode;
    }
  }

  jumpToCommand(direction: -1 | 1): boolean {
    const valid = this.commandMarkers.filter((m) => !m.isDisposed && m.line >= 0);
    this.commandMarkers = valid;
    if (valid.length === 0) return false;
    const viewportY = this.term.buffer.active.viewportY;
    if (direction < 0) {
      for (let i = valid.length - 1; i >= 0; i--) {
        if (valid[i].line < viewportY) {
          this.term.scrollToLine(valid[i].line);
          return true;
        }
      }
      return false;
    }
    for (let i = 0; i < valid.length; i++) {
      if (valid[i].line > viewportY) {
        this.term.scrollToLine(valid[i].line);
        return true;
      }
    }
    this.term.scrollToBottom();
    return true;
  }

  isVisible() {
    return this.visible;
  }
  persistSnapshot() {
    if (!this.mounted || this.disposed || this.renderedOffset <= 0) return;
    if (this.term.buffer.normal.length > MAX_SNAPSHOT_ROWS) return;
    try {
      if (!this.serializeAddon) {
        this.serializeAddon = new SerializeAddon();
        this.term.loadAddon(this.serializeAddon);
      }
      const text = this.serializeAddon.serialize();
      if (!text) return;
      const bytes = utf8Encoder.encode(text);
      if (bytes.byteLength > 2 * 1024 * 1024) return;
      terminalTransport.saveSnapshot(
        this.id,
        this.renderedOffset,
        this.term.cols,
        this.term.rows,
        bytes,
      );
    } catch {}
  }
  message(value: string) {
    this.status = value;
    this.notify();
  }
  send(data: string) {
    if (!data || !this.running || this.disposed) return;
    if (!terminalTransport.sendInput(this.id, data))
      this.message(msg("The terminal is not connected yet. The latest input was not sent."));
  }
  discardPendingInput() {
    terminalTransport.discardPendingInput(this.id);
  }
  setVisible(visible: boolean) {
    if (this.disposed) return;
    const changed = this.visible !== visible;
    this.visible = visible;
    if (this.connected && changed) {
      terminalTransport.setVisibility(this.id, visible);
    }
    if (visible) {
      clearTimeout(this.reclaim);
      this.syncWebGL();
      if (changed) {
        this.requestFit();
        try {
          this.term.refresh(0, Math.max(0, this.term.rows - 1));
        } catch {}
      }
    } else {
      webglPool.markHidden(this.id);
    }
  }
  private syncWebGL() {
    if (!this.mounted || this.disposed) return;
    if (!prefs().terminalGPU) {
      webglPool.release(this.id);
      return;
    }
    if (!this.visible) {
      webglPool.markHidden(this.id);
      return;
    }
    webglPool.acquire({
      id: this.id,
      term: this.term,
      onFallback: () => {
        if (this.visible && !this.disposed) {
          requestAnimationFrame(() => this.syncWebGL());
        }
      },
    });
  }
  connect() {
    if (this.connected || this.disposed || !this.running) return;
    this.connected = true;
    terminalTransport.attach(this.id, {
      getAttachState: () => ({
        offset: this.offset,
        cols: this.term.cols,
        rows: this.term.rows,
        visible: this.visible,
      }),
      onOpen: () => {
        if (this.running) this.message("");
      },
      onReconnecting: () => {
        if (this.running) this.message(msg("Reconnecting…"));
      },
      onSnapshot: (offset, _cols, _rows, data) => {
        this.replaying = true;
        this.kitty.reset();
        this.colorScheme.reset();
        this.offset = offset;
        this.replayEnd = offset;
        this.renderedOffset = offset;
        this.term.reset();
        const copy = data.slice();
        this.term.write(copy, () => {
          this.renderedOffset = offset;
          this.replaying = false;
        });
      },
      onReset: (offset, _reason, replayEnd) => {
        this.replaying = true;
        this.replayEnd = replayEnd;
        this.kitty.reset();
        this.colorScheme.reset();
        this.offset = offset;
        this.renderedOffset = offset;
        this.term.reset();
      },
      onOutput: (endOffset, data) => {
        const delta = Math.max(0, endOffset - this.offset);
        this.offset = endOffset;
        const wasReplaying = this.replaying;
        const copy = data.slice();
        const decoded = utf8Decoder.decode(copy, { stream: true });
        this.kitty.scan(decoded);
        this.colorScheme.scan(decoded);
        this.term.write(copy, () => {
          this.renderedOffset = endOffset;
          if (wasReplaying && endOffset >= this.replayEnd) this.replaying = false;
          terminalTransport.ack(this.id, endOffset, delta);
        });
      },
      onExited: (code) => {
        this.running = false;
        this.exitCode = code;
        this.connected = false;
        terminalTransport.detach(this.id);
        this.message(msg("Exited ({{code}})", { code }));
      },
      onError: (text) => {
        if (this.running) this.message(text);
      },
    });
  }
  configure() {
    const s = prefs();
    applyTerminalAppearance(this.term, this.host, s);
    this.term.options.scrollback = s.terminalScrollback;
    this.term.options.macOptionIsMeta = s.terminalOptionAlt;
    const dark = isTerminalDarkTheme();
    if (dark !== this.lastDarkTheme) {
      this.lastDarkTheme = dark;
      if (this.colorScheme.isSubscribed() && !this.replaying) {
        this.send(colorSchemeReply(dark));
      }
    }
    if (this.mounted && s.terminalInlineImages && !this.images) {
      this.images = new ImageAddon();
      this.term.loadAddon(this.images);
    } else if (!s.terminalInlineImages && this.images) {
      this.images.dispose();
      this.images = undefined;
    }
    if (this.mounted && s.terminalLigatures && !this.ligatures) {
      this.ligatures = new LigaturesAddon();
      this.term.loadAddon(this.ligatures);
    }
    if (!s.terminalLigatures && this.ligatures) {
      this.ligatures.dispose();
      this.ligatures = undefined;
    }
  }
  mount(el: HTMLElement) {
    clearTimeout(this.reclaim);
    if (this.host.parentElement !== el) el.append(this.host);
    if (!this.mounted) {
      this.term.open(this.host);
      this.mounted = true;
      this.imeGuard.dispose();
      this.imeGuard = attachImeGuard(this.term.textarea || this.host);
    }
    let frame = 0,
      live = true,
      pendingResize = false;

    const flushResize = () => {
      if (!live || !this.visible) return;
      const dims = safeFit(el, this.term, this.fit);
      if (!dims) return;
      if (isResizeHeld()) {
        pendingResize = true;
        return;
      }
      pendingResize = false;
      if (dims.cols !== this.lastCols || dims.rows !== this.lastRows) {
        this.lastCols = dims.cols;
        this.lastRows = dims.rows;
        if (this.running && this.connected) {
          terminalTransport.sendResize(this.id, dims.cols, dims.rows);
        }
      }
    };
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(flushResize);
    };
    this.requestFit = resize;

    const configure = () => {
      if (!live) return;
      this.configure();
      this.syncWebGL();
      resize();
    };
    configure();
    const sub = useSettingsStore.subscribe(configure);
    const theme = new MutationObserver(configure);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    const obs = new ResizeObserver(resize);
    obs.observe(el);
    const stopHold = onResizeHoldEnd(() => {
      if (pendingResize) resize();
    });
    const stopFonts = onTerminalFontsLoaded(() => {
      if (live && this.visible) resize();
    });
    return () => {
      live = false;
      this.requestFit = () => {};
      sub();
      theme.disconnect();
      obs.disconnect();
      stopHold();
      stopFonts();
      cancelAnimationFrame(frame);
      this.park();
    };
  }
  park() {
    if (this.disposed) return;
    this.setVisible(false);
    clearTimeout(this.reclaim);
    this.reclaim = setTimeout(() => {
      if (!this.visible && panes.get(this.id) === this) {
        this.persistSnapshot();
        disposePane(this.id);
      }
    }, HIBERNATE_RECLAIM_MS);
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.reclaim);
    this.imeGuard.dispose();
    this.protocolDisposable?.dispose();
    for (const m of this.commandMarkers) {
      try {
        m.dispose();
      } catch {}
    }
    this.commandMarkers = [];
    webglPool.reset(this.id);
    if (this.connected) {
      this.connected = false;
      terminalTransport.detach(this.id);
    }
    this.host.remove();
    this.term.dispose();
  }
}
