import type { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";

export const MAX_ACTIVE_WEBGL = 6;
export const HIDDEN_WEBGL_RELEASE_MS = 30_000;
const CONTEXT_LOSS_WINDOW_MS = 60_000;
const MAX_CONTEXT_LOSSES = 3;

export type WebGLAddonLike = {
  dispose: () => void;
  onContextLoss: (cb: () => void) => { dispose: () => void } | void;
};

export type WebGLPoolEntry = {
  id: string;
  term: Terminal;
  createAddon?: () => WebGLAddonLike;
  onFallback?: () => void;
};

type Slot = {
  id: string;
  term: Terminal;
  addon: WebGLAddonLike;
  visible: boolean;
  lastUsed: number;
  releaseTimer?: ReturnType<typeof setTimeout>;
  onFallback?: () => void;
};

export class WebGLPool {
  private slots = new Map<string, Slot>();
  private losses = new Map<string, number[]>();
  private seq = 0;

  constructor(
    readonly maxActive = MAX_ACTIVE_WEBGL,
    readonly hiddenReleaseMs = HIDDEN_WEBGL_RELEASE_MS,
  ) {}

  activeCount() {
    return this.slots.size;
  }

  has(id: string) {
    return this.slots.has(id);
  }

  isDisabledByContextLoss(id: string, now = Date.now()) {
    const recent = (this.losses.get(id) ?? []).filter(
      (t) => now - t < CONTEXT_LOSS_WINDOW_MS,
    );
    if (recent.length > 0) this.losses.set(id, recent);
    else this.losses.delete(id);
    return recent.length >= MAX_CONTEXT_LOSSES;
  }

  acquire(entry: WebGLPoolEntry, now = Date.now()): boolean {
    const existing = this.slots.get(entry.id);
    if (existing) {
      if (existing.releaseTimer) {
        clearTimeout(existing.releaseTimer);
        existing.releaseTimer = undefined;
      }
      existing.visible = true;
      existing.lastUsed = ++this.seq;
      return true;
    }

    if (this.isDisabledByContextLoss(entry.id, now)) return false;

    while (this.slots.size >= this.maxActive) {
      if (!this.evictOne()) return false;
    }

    let addon: WebGLAddonLike;
    try {
      addon = entry.createAddon ? entry.createAddon() : new WebglAddon();
      entry.term.loadAddon(addon as unknown as WebglAddon);
    } catch {
      return false;
    }

    const slot: Slot = {
      id: entry.id,
      term: entry.term,
      addon,
      visible: true,
      lastUsed: ++this.seq,
      onFallback: entry.onFallback,
    };
    this.slots.set(entry.id, slot);

    addon.onContextLoss(() => {
      if (this.slots.get(entry.id) !== slot) return;
      this.release(entry.id);
      const list = (this.losses.get(entry.id) ?? []).filter(
        (t) => Date.now() - t < CONTEXT_LOSS_WINDOW_MS,
      );
      list.push(Date.now());
      this.losses.set(entry.id, list);
      slot.onFallback?.();
    });

    return true;
  }

  markHidden(id: string) {
    const slot = this.slots.get(id);
    if (!slot) return;
    slot.visible = false;
    if (slot.releaseTimer) clearTimeout(slot.releaseTimer);
    slot.releaseTimer = setTimeout(() => {
      const current = this.slots.get(id);
      if (current === slot && !current.visible) {
        this.release(id);
      }
    }, this.hiddenReleaseMs);
  }

  release(id: string) {
    const slot = this.slots.get(id);
    if (!slot) return;
    if (slot.releaseTimer) clearTimeout(slot.releaseTimer);
    this.slots.delete(id);
    try {
      slot.addon.dispose();
    } catch {}
  }

  clearAllTextureAtlases() {
    for (const slot of this.slots.values()) {
      try {
        slot.term.clearTextureAtlas();
      } catch {}
    }
  }

  reset(id: string) {
    this.release(id);
    this.losses.delete(id);
  }

  private evictOne(): boolean {
    let victim: Slot | undefined;
    // Prefer evicting the least recently used hidden slot first.
    for (const slot of this.slots.values()) {
      if (!slot.visible && (!victim || slot.lastUsed < victim.lastUsed)) {
        victim = slot;
      }
    }
    if (!victim) {
      for (const slot of this.slots.values()) {
        if (!victim || slot.lastUsed < victim.lastUsed) {
          victim = slot;
        }
      }
    }
    if (!victim) return false;
    this.release(victim.id);
    return true;
  }
}

export const webglPool = new WebGLPool();

let fontListenerInstalled = false;
const fontCallbacks = new Set<() => void>();

export function onTerminalFontsLoaded(cb: () => void): () => void {
  fontCallbacks.add(cb);
  if (!fontListenerInstalled && typeof document !== "undefined" && document.fonts) {
    fontListenerInstalled = true;
    document.fonts.addEventListener("loadingdone", () => {
      webglPool.clearAllTextureAtlases();
      for (const fn of fontCallbacks) {
        try {
          fn();
        } catch {}
      }
    });
  }
  return () => {
    fontCallbacks.delete(cb);
  };
}
