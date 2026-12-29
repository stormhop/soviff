import { api } from "../../shared/api/client";

export const MUX_VERSION = 1;

export const FRAME_OUTPUT = 0x01;
export const FRAME_SNAPSHOT = 0x02;
export const FRAME_EXITED = 0x03;
export const FRAME_META = 0x04;
export const FRAME_RESET = 0x05;
export const FRAME_ERROR = 0x06;

export const FRAME_ATTACH = 0x10;
export const FRAME_DETACH = 0x11;
export const FRAME_INPUT = 0x12;
export const FRAME_RESIZE = 0x13;
export const FRAME_ACK = 0x14;
export const FRAME_VISIBILITY = 0x15;
export const FRAME_SAVE_SNAPSHOT = 0x16;

export const FRAME_PING = 0x20;
export const FRAME_PONG = 0x21;

export const RESET_REASON_GAP = 1;

const ACK_BYTE_THRESHOLD = 32 * 1024;
const ACK_FLUSH_DELAY_MS = 16;
const RECONNECT_MIN_MS = 100;
const RECONNECT_MAX_MS = 2000;
export const PENDING_INPUT_BYTES = 1024 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type DecodedMuxFrame = {
  type: number;
  id: string;
  payload: Uint8Array;
};

export function encodeMuxFrame(
  type: number,
  id: string,
  payload: Uint8Array = new Uint8Array(0),
): Uint8Array {
  const idBytes = encoder.encode(id);
  const out = new Uint8Array(3 + idBytes.length + payload.length);
  out[0] = MUX_VERSION;
  out[1] = type;
  out[2] = idBytes.length;
  out.set(idBytes, 3);
  if (payload.length > 0) out.set(payload, 3 + idBytes.length);
  return out;
}

export function decodeMuxFrame(buffer: ArrayBuffer): DecodedMuxFrame | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 3 || bytes[0] !== MUX_VERSION) return null;
  const idLen = bytes[2];
  if (idLen > 128 || bytes.length < 3 + idLen) return null;
  const id = decoder.decode(bytes.subarray(3, 3 + idLen));
  const payload = bytes.subarray(3 + idLen);
  return { type: bytes[1], id, payload };
}

function writeUint64BE(view: DataView, offset: number, value: number) {
  const safe = Math.max(0, Math.floor(value));
  view.setBigUint64(offset, BigInt(safe), false);
}

function readUint64BE(view: DataView, offset: number): number {
  return Number(view.getBigUint64(offset, false));
}

export type TransportListener = {
  getAttachState: () => {
    offset: number;
    cols: number;
    rows: number;
    visible: boolean;
  };
  onOpen: () => void;
  onReconnecting: () => void;
  onOutput: (endOffset: number, data: Uint8Array) => void;
  onSnapshot?: (offset: number, cols: number, rows: number, data: Uint8Array) => void;
  onReset: (offset: number, reason: number, replayEnd: number) => void;
  onExited: (code: number) => void;
  onError: (message: string) => void;
};

type TransportEndpoint = { url: string; token: string };

type AckState = {
  offset: number;
  pendingBytes: number;
  timer?: ReturnType<typeof setTimeout>;
};

export class TerminalTransport {
  private ws?: WebSocket;
  private endpoint?: TransportEndpoint;
  private connecting = false;
  private reconnectDelay = RECONNECT_MIN_MS;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private listeners = new Map<string, TransportListener>();
  private inputSeq = new Map<string, number>();
  private pendingFrames = new Map<string, { frames: Uint8Array[]; bytes: number; full: boolean }>();
  private ackState = new Map<string, AckState>();

  attach(id: string, listener: TransportListener) {
    this.listeners.set(id, listener);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendAttach(id, listener);
      listener.onOpen();
      return;
    }
    void this.ensureConnected();
  }

  detach(id: string) {
    const had = this.listeners.delete(id);
    this.discardPendingInput(id);
    const ack = this.ackState.get(id);
    if (ack?.timer) clearTimeout(ack.timer);
    this.ackState.delete(id);
    if (had && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(encodeMuxFrame(FRAME_DETACH, id));
    }
    if (this.listeners.size === 0) {
      this.disconnectIdle();
    }
  }

  sendInput(id: string, data: string) {
    if (!data) return true;
    const seq = ((this.inputSeq.get(id) ?? 0) + 1) >>> 0;
    const textBytes = encoder.encode(data);
    const payload = new Uint8Array(4 + textBytes.length);
    new DataView(payload.buffer).setUint32(0, seq, false);
    payload.set(textBytes, 4);
    const frame = encodeMuxFrame(FRAME_INPUT, id, payload);
    if (!this.sendOrQueue(id, frame)) return false;
    this.inputSeq.set(id, seq);
    return true;
  }

  discardPendingInput(id: string) {
    if (this.listeners.has(id)) return;
    this.pendingFrames.delete(id);
    this.inputSeq.delete(id);
  }

  sendResize(id: string, cols: number, rows: number) {
    if (cols <= 0 || rows <= 0) return;
    const payload = new Uint8Array(4);
    const view = new DataView(payload.buffer);
    view.setUint16(0, cols, false);
    view.setUint16(2, rows, false);
    const frame = encodeMuxFrame(FRAME_RESIZE, id, payload);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(frame);
    }
  }

  setVisibility(id: string, visible: boolean) {
    const payload = new Uint8Array([visible ? 1 : 0]);
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(encodeMuxFrame(FRAME_VISIBILITY, id, payload));
    }
  }

  saveSnapshot(
    id: string,
    offset: number,
    cols: number,
    rows: number,
    data: Uint8Array,
  ) {
    if (this.ws?.readyState !== WebSocket.OPEN || data.byteLength === 0) return;
    const payload = new Uint8Array(12 + data.byteLength);
    const view = new DataView(payload.buffer);
    writeUint64BE(view, 0, offset);
    view.setUint16(8, Math.max(0, cols), false);
    view.setUint16(10, Math.max(0, rows), false);
    payload.set(data, 12);
    this.ws.send(encodeMuxFrame(FRAME_SAVE_SNAPSHOT, id, payload));
  }

  ack(id: string, renderedOffset: number, deltaBytes: number) {
    if (!this.listeners.has(id)) return;
    let state = this.ackState.get(id);
    if (!state) {
      state = { offset: renderedOffset, pendingBytes: 0 };
      this.ackState.set(id, state);
    }
    if (renderedOffset > state.offset) state.offset = renderedOffset;
    state.pendingBytes += Math.max(0, deltaBytes);

    if (state.pendingBytes >= ACK_BYTE_THRESHOLD) {
      this.flushAck(id);
      return;
    }
    if (!state.timer) {
      state.timer = setTimeout(() => this.flushAck(id), ACK_FLUSH_DELAY_MS);
    }
  }

  private flushAck(id: string) {
    const state = this.ackState.get(id);
    if (!state) return;
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = undefined;
    }
    if (state.pendingBytes === 0) return;
    state.pendingBytes = 0;
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const payload = new Uint8Array(8);
    writeUint64BE(new DataView(payload.buffer), 0, state.offset);
    this.ws.send(encodeMuxFrame(FRAME_ACK, id, payload));
  }

  private sendOrQueue(id: string, frame: Uint8Array) {
    if (this.ws?.readyState === WebSocket.OPEN && this.listeners.has(id)) {
      this.ws.send(frame);
      return true;
    }
    let q = this.pendingFrames.get(id);
    if (!q) {
      q = { frames: [], bytes: 0, full: false };
      this.pendingFrames.set(id, q);
    }
    void this.ensureConnected();
    if (q.full || q.bytes + frame.byteLength > PENDING_INPUT_BYTES) {
      q.full = true;
      return false;
    }
    q.frames.push(frame);
    q.bytes += frame.byteLength;
    return true;
  }

  private sendAttach(id: string, listener: TransportListener) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const { offset, cols, rows, visible } = listener.getAttachState();
    const payload = new Uint8Array(13);
    const view = new DataView(payload.buffer);
    writeUint64BE(view, 0, offset);
    view.setUint16(8, Math.max(0, cols), false);
    view.setUint16(10, Math.max(0, rows), false);
    payload[12] = visible ? 1 : 0;
    this.ws.send(encodeMuxFrame(FRAME_ATTACH, id, payload));
    const queued = this.pendingFrames.get(id);
    if (queued) {
      this.pendingFrames.delete(id);
      for (const frame of queued.frames) {
        this.ws.send(frame);
      }
    }
  }

  private async ensureConnected() {
    if (
      this.connecting ||
      this.ws?.readyState === WebSocket.OPEN ||
      this.ws?.readyState === WebSocket.CONNECTING ||
      this.listeners.size === 0
    ) {
      return;
    }
    this.connecting = true;
    try {
      if (!this.endpoint) {
        this.endpoint = await api<TransportEndpoint>("pty/transport");
      }
      if (this.listeners.size === 0) return;
      const ws = new WebSocket(
        `${this.endpoint.url}?token=${encodeURIComponent(this.endpoint.token)}`,
      );
      ws.binaryType = "arraybuffer";
      this.ws = ws;

      let opened = false;
      ws.onopen = () => {
        if (this.ws !== ws) return;
        opened = true;
        this.reconnectDelay = RECONNECT_MIN_MS;
        for (const [id, listener] of this.listeners) {
          this.sendAttach(id, listener);
          listener.onOpen();
        }
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws || !(event.data instanceof ArrayBuffer)) return;
        this.dispatch(event.data);
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        // Force fresh transport lookup in case the backend restarted on a new port/token.
        this.endpoint = undefined;
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = undefined;
        if (!opened) this.endpoint = undefined;
        if (this.listeners.size === 0) return;
        for (const listener of this.listeners.values()) {
          listener.onReconnecting();
        }
        this.scheduleReconnect();
      };
    } catch {
      this.endpoint = undefined;
      if (this.listeners.size > 0) {
        for (const listener of this.listeners.values()) {
          listener.onReconnecting();
        }
        this.scheduleReconnect();
      }
    } finally {
      this.connecting = false;
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this.listeners.size === 0) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(RECONNECT_MAX_MS, delay * 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.ensureConnected();
    }, delay);
  }

  private disconnectIdle() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    const ws = this.ws;
    this.ws = undefined;
    if (ws && ws.readyState !== WebSocket.CLOSED) {
      ws.close();
    }
  }

  private dispatch(buffer: ArrayBuffer) {
    const frame = decodeMuxFrame(buffer);
    if (!frame) return;
    if (frame.type === FRAME_PING && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(encodeMuxFrame(FRAME_PONG, frame.id, frame.payload));
      return;
    }
    const listener = this.listeners.get(frame.id);
    if (!listener) return;

    const view = new DataView(
      frame.payload.buffer,
      frame.payload.byteOffset,
      frame.payload.byteLength,
    );
    switch (frame.type) {
      case FRAME_OUTPUT: {
        if (frame.payload.byteLength < 8) return;
        const endOffset = readUint64BE(view, 0);
        const data = frame.payload.subarray(8);
        listener.onOutput(endOffset, data);
        break;
      }
      case FRAME_SNAPSHOT: {
        if (frame.payload.byteLength < 13) return;
        const offset = readUint64BE(view, 0);
        const cols = view.getUint16(8, false);
        const rows = view.getUint16(10, false);
        const data = frame.payload.subarray(13);
        listener.onSnapshot?.(offset, cols, rows, data);
        break;
      }
      case FRAME_RESET: {
        if (frame.payload.byteLength < 9) return;
        const offset = readUint64BE(view, 0);
        const reason = frame.payload[8];
        const replayEnd = frame.payload.byteLength >= 17 ? readUint64BE(view, 9) : offset;
        listener.onReset(offset, reason, replayEnd);
        break;
      }
      case FRAME_EXITED: {
        if (frame.payload.byteLength < 4) return;
        const code = view.getInt32(0, false);
        listener.onExited(code);
        break;
      }
      case FRAME_ERROR: {
        listener.onError(decoder.decode(frame.payload));
        break;
      }
    }
  }
}

export const terminalTransport = new TerminalTransport();
