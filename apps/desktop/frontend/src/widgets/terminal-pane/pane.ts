import { applyTerminalAppearance } from "./appearance";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { ImageAddon } from "@xterm/addon-image";
import { LigaturesAddon } from "@xterm/addon-ligatures";
import { api } from "../../shared/api/client";
import { useSettingsStore } from "../../entities/settings/model/settings-store";
import "@xterm/xterm/css/xterm.css";

import { activateLink, webActions, type LinkMenu } from "../browser-pane/LinkActionsMenu";
const panes = new Map<string, Pane>();
const prefs = () => useSettingsStore.getState().settings;
export function getPane(id: string, workspaceId: string) {
  let pane = panes.get(id);
  if (!pane) {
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
  notify = () => {};
  showLinkMenu = (_menu: LinkMenu) => {};
  private mounted = false;
  private offset = 0;
  renderedOffset = 0;
  private source?: EventSource;
  private gpu?: WebglAddon;
  private ligatures?: LigaturesAddon;
  private images?: ImageAddon;
  private disposed = false;
  private losses: number[] = [];
  private input = "";
  private timer?: ReturnType<typeof setTimeout>;
  private writes = Promise.resolve();
  private reclaim?: ReturnType<typeof setTimeout>;
  constructor(
    readonly id: string,
    workspaceId: string,
  ) {
    this.host.className = "terminal-grid";
    for (const addon of [
      this.fit,
      this.search,
      new Unicode11Addon(),
      new WebLinksAddon(
        (event, url) => activateLink(event, this.term.textarea || this.host, webActions(url, workspaceId), this.showLinkMenu),
      ),
    ])
      this.term.loadAddon(addon);
    this.term.unicode.activeVersion = "11";
    this.term.onData((data) => this.send(data));
    this.term.onSelectionChange(() => {
      if (prefs().terminalCopySelect && this.term.hasSelection())
        void navigator.clipboard
          .writeText(this.term.getSelection())
          .catch((e) => this.message(String(e)));
    });
    this.term.parser.registerOscHandler(52, (data) => {
      if (!prefs().terminalClipboard) return true;
      const encoded = data.slice(data.indexOf(";") + 1);
      if (encoded !== "?") {
        try {
          void navigator.clipboard
            .writeText(
              new TextDecoder().decode(
                Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
              ),
            )
            .catch((e) => this.message(String(e)));
        } catch {}
      }
      return true;
    });
  }
  message(value: string) {
    this.status = value;
    this.notify();
  }
  send(data: string) {
    this.input += data;
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 4);
  }
  private flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const data = this.input;
    this.input = "";
    if (data)
      this.writes = this.writes
        .then(() => api<void>("pty/input", { id: this.id, data }))
        .catch((e) => this.message(String(e)));
  }
  connect() {
    if (this.source || this.disposed || !this.running) return;
    const source = new EventSource(
      "/api/pty/stream?id=" +
        encodeURIComponent(this.id) +
        "&since=" +
        this.offset,
    );
    this.source = source;
    source.onmessage = (e) => {
      if (this.source !== source) return;
      const data = Uint8Array.from(atob(e.data), (c) => c.charCodeAt(0));
      this.offset = Number(e.lastEventId);
      const offset = this.offset;
      this.term.write(data, () => { this.renderedOffset = offset; });
    };
    source.onopen = () => this.message("");
    source.onerror = () => this.message("Reconnecting…");
    source.addEventListener("exited", (e) => {
      this.running = false;
      source.close();
      this.message("Exited (" + (e as MessageEvent).data + ")");
    });
  }
  configure() {
    const s = prefs();
    applyTerminalAppearance(this.term, this.host, s);
    this.term.options.scrollback = s.terminalScrollback;
    this.term.options.macOptionIsMeta = s.terminalOptionAlt;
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
    el.append(this.host);
    if (!this.mounted) {
      this.term.open(this.host);
      this.mounted = true;
    }
    let frame = 0,
      live = true,
      cols = 0,
      rows = 0;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (el.clientWidth < 10 || el.clientHeight < 10) return;
        this.fit.fit();
        if (cols !== this.term.cols || rows !== this.term.rows) {
          cols = this.term.cols;
          rows = this.term.rows;
          if (this.running)
            void api("pty/resize", { id: this.id, cols, rows }).catch((e) => {
              if (this.running && live) this.message(String(e));
            });
        }
      });
    };
    const configure = () => {
      if (!live) return;
      this.configure();
      if (
        prefs().terminalGPU &&
        !this.gpu &&
        this.losses.filter((t) => Date.now() - t < 60000).length < 3
      ) {
        try {
          const gpu = new WebglAddon();
          this.term.loadAddon(gpu);
          this.gpu = gpu;
          gpu.onContextLoss(() => {
            gpu.dispose();
            this.gpu = undefined;
            this.losses.push(Date.now());
            requestAnimationFrame(configure);
          });
        } catch {}
      } else if (!prefs().terminalGPU) {
        this.gpu?.dispose();
        this.gpu = undefined;
      }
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
    return () => {
      live = false;
      sub();
      theme.disconnect();
      obs.disconnect();
      cancelAnimationFrame(frame);
      this.gpu?.dispose();
      this.gpu = undefined;
      this.source?.close();
      this.source = undefined;
      this.host.remove();
      if (!this.disposed)
        this.reclaim = setTimeout(() => {
          if (panes.get(this.id) === this) disposePane(this.id);
        }, 60000);
    };
  }
  dispose() {
    this.disposed = true;
    this.flush();
    clearTimeout(this.reclaim);
    this.source?.close();
    this.term.dispose();
  }
}
