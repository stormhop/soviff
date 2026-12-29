import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeMuxFrame,
  encodeMuxFrame,
  FRAME_ACK,
  FRAME_ATTACH,
  FRAME_EXITED,
  FRAME_INPUT,
  FRAME_OUTPUT,
  FRAME_RESET,
  FRAME_RESIZE,
  FRAME_VISIBILITY,
  MUX_VERSION,
  RESET_REASON_GAP,
  PENDING_INPUT_BYTES,
  TerminalTransport,
} from "./transport";

const apiMock = vi.fn();
vi.mock("../../shared/api/client", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  binaryType = "blob";
  sent: Uint8Array[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }
  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }
  send(data: Uint8Array) {
    this.sent.push(new Uint8Array(data));
  }
  receive(frame: Uint8Array) {
    const copy = frame.slice();
    this.onmessage?.({ data: copy.buffer });
  }
  close() {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.();
  }
}

describe("terminal binary mux transport", () => {
  const OriginalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    apiMock.mockReset();
    apiMock.mockResolvedValue({ url: "ws://127.0.0.1:9999/pty", token: "tok123" });
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket;
  });

  afterEach(() => {
    vi.useRealTimers();
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = OriginalWebSocket;
  });

  it("encodes and decodes binary mux frames identically to Go wire format", () => {
    const payload = new Uint8Array([1, 2, 3, 4]);
    const encoded = encodeMuxFrame(FRAME_OUTPUT, "pane-42", payload);
    expect(encoded[0]).toBe(MUX_VERSION);
    expect(encoded[1]).toBe(FRAME_OUTPUT);
    expect(encoded[2]).toBe(7);

    const decoded = decodeMuxFrame(encoded.buffer as ArrayBuffer);
    expect(decoded).not.toBeNull();
    expect(decoded!.type).toBe(FRAME_OUTPUT);
    expect(decoded!.id).toBe("pane-42");
    expect(Array.from(decoded!.payload)).toEqual([1, 2, 3, 4]);
  });

  it("queues input until a new pane attaches on an open connection", async () => {
    const transport = new TerminalTransport();
    const listener = {
      getAttachState: () => ({ offset: 0, cols: 80, rows: 24, visible: true }),
      onOpen: vi.fn(),
      onReconnecting: vi.fn(),
      onOutput: vi.fn(),
      onReset: vi.fn(),
      onExited: vi.fn(),
      onError: vi.fn(),
    };
    transport.attach("first", listener);
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const sent = ws.sent.length;
    transport.sendInput("second", "early input\n");
    expect(ws.sent).toHaveLength(sent);
    transport.attach("second", listener);
    expect(ws.sent).toHaveLength(sent + 2);
    expect(decodeMuxFrame(ws.sent[sent].buffer as ArrayBuffer)!.type).toBe(FRAME_ATTACH);
    const input = decodeMuxFrame(ws.sent[sent + 1].buffer as ArrayBuffer)!;
    expect(input.type).toBe(FRAME_INPUT);
    expect(new TextDecoder().decode(input.payload.subarray(4))).toBe("early input\n");
  });

  it("keeps every early keystroke and refuses input past the byte limit", async () => {
    const transport = new TerminalTransport();
    const listener = {
      getAttachState: () => ({ offset: 0, cols: 80, rows: 24, visible: true }),
      onOpen: vi.fn(),
      onReconnecting: vi.fn(),
      onOutput: vi.fn(),
      onReset: vi.fn(),
      onExited: vi.fn(),
      onError: vi.fn(),
    };
    transport.attach("first", listener);
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const typed = Array.from({ length: 1000 }, (_, i) => String.fromCharCode(97 + (i % 26)));
    for (const key of typed) expect(transport.sendInput("typed", key)).toBe(true);
    expect(transport.sendInput("typed", "x".repeat(PENDING_INPUT_BYTES))).toBe(false);
    expect(transport.sendInput("typed", "z")).toBe(false);
    const sent = ws.sent.length;
    transport.attach("typed", listener);
    const frames = ws.sent.slice(sent + 1).map((frame) => decodeMuxFrame(frame.buffer as ArrayBuffer)!);
    expect(frames.map((frame) => new TextDecoder().decode(frame.payload.subarray(4))).join("")).toBe(typed.join(""));
    expect(transport.sendInput("typed", "z")).toBe(true);
    const last = decodeMuxFrame(ws.sent.at(-1)!.buffer as ArrayBuffer)!;
    expect(new DataView(last.payload.buffer, last.payload.byteOffset).getUint32(0)).toBe(typed.length + 1);
  });

  it("discards queued input when opening a pane fails", async () => {
    const transport = new TerminalTransport();
    const listener = {
      getAttachState: () => ({ offset: 0, cols: 80, rows: 24, visible: true }),
      onOpen: vi.fn(),
      onReconnecting: vi.fn(),
      onOutput: vi.fn(),
      onReset: vi.fn(),
      onExited: vi.fn(),
      onError: vi.fn(),
    };
    transport.attach("first", listener);
    await Promise.resolve();
    const ws = FakeWebSocket.instances[0];
    ws.open();
    const sent = ws.sent.length;
    transport.sendInput("failed", "stale input\n");
    transport.discardPendingInput("failed");
    transport.attach("failed", listener);
    expect(ws.sent).toHaveLength(sent + 1);
    expect(decodeMuxFrame(ws.sent[sent].buffer as ArrayBuffer)!.type).toBe(FRAME_ATTACH);
  });

  it("multiplexes attach, input, resize, visibility, output, reset, exit, and coalesced ACK", async () => {
    const transport = new TerminalTransport();
    const onOpen = vi.fn();
    const onReconnecting = vi.fn();
    const onOutput = vi.fn();
    const onReset = vi.fn();
    const onExited = vi.fn();
    const onError = vi.fn();

    transport.attach("t1", {
      getAttachState: () => ({ offset: 100, cols: 120, rows: 40, visible: true }),
      onOpen,
      onReconnecting,
      onOutput,
      onReset,
      onExited,
      onError,
    });
    // Input sent before WS opens should be queued and flushed right after ATTACH.
    transport.sendInput("t1", "ls\n");

    await Promise.resolve();
    expect(FakeWebSocket.instances).toHaveLength(1);
    const ws = FakeWebSocket.instances[0];
    expect(ws.url).toBe("ws://127.0.0.1:9999/pty?token=tok123");
    expect(ws.binaryType).toBe("arraybuffer");

    ws.open();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(ws.sent).toHaveLength(2);

    const attachFrame = decodeMuxFrame(ws.sent[0].buffer as ArrayBuffer)!;
    expect(attachFrame.type).toBe(FRAME_ATTACH);
    expect(attachFrame.id).toBe("t1");
    const attachView = new DataView(attachFrame.payload.buffer, attachFrame.payload.byteOffset);
    expect(Number(attachView.getBigUint64(0, false))).toBe(100);
    expect(attachView.getUint16(8, false)).toBe(120);
    expect(attachView.getUint16(10, false)).toBe(40);
    expect(attachFrame.payload[12]).toBe(1);

    const inputFrame = decodeMuxFrame(ws.sent[1].buffer as ArrayBuffer)!;
    expect(inputFrame.type).toBe(FRAME_INPUT);
    expect(new TextDecoder().decode(inputFrame.payload.subarray(4))).toBe("ls\n");

    // Resize & visibility frames
    transport.sendResize("t1", 90, 25);
    transport.setVisibility("t1", false);
    expect(decodeMuxFrame(ws.sent[2].buffer as ArrayBuffer)!.type).toBe(FRAME_RESIZE);
    expect(decodeMuxFrame(ws.sent[3].buffer as ArrayBuffer)!.type).toBe(FRAME_VISIBILITY);

    // Coalesced ACK: small delta flushes on 16ms timer; >=32KiB flushes immediately.
    transport.ack("t1", 200, 100);
    expect(ws.sent).toHaveLength(4);
    vi.advanceTimersByTime(16);
    expect(ws.sent).toHaveLength(5);
    const ack1 = decodeMuxFrame(ws.sent[4].buffer as ArrayBuffer)!;
    expect(ack1.type).toBe(FRAME_ACK);
    expect(Number(new DataView(ack1.payload.buffer, ack1.payload.byteOffset).getBigUint64(0, false))).toBe(200);

    transport.ack("t1", 40000, 39800);
    expect(ws.sent).toHaveLength(6);
    const ack2 = decodeMuxFrame(ws.sent[5].buffer as ArrayBuffer)!;
    expect(ack2.type).toBe(FRAME_ACK);
    expect(Number(new DataView(ack2.payload.buffer, ack2.payload.byteOffset).getBigUint64(0, false))).toBe(40000);

    // Server -> Client RESET, OUTPUT, EXITED
    const resetPayload = new Uint8Array(17);
    new DataView(resetPayload.buffer).setBigUint64(0, 500n, false);
    resetPayload[8] = RESET_REASON_GAP;
    new DataView(resetPayload.buffer).setBigUint64(9, 900n, false);
    ws.receive(encodeMuxFrame(FRAME_RESET, "t1", resetPayload));
    expect(onReset).toHaveBeenCalledWith(500, RESET_REASON_GAP, 900);

    const outPayload = new Uint8Array(8 + 2);
    new DataView(outPayload.buffer).setBigUint64(0, 502n, false);
    outPayload.set([79, 75], 8);
    ws.receive(encodeMuxFrame(FRAME_OUTPUT, "t1", outPayload));
    expect(onOutput).toHaveBeenCalledTimes(1);
    expect(onOutput.mock.calls[0][0]).toBe(502);
    expect(new TextDecoder().decode(onOutput.mock.calls[0][1])).toBe("OK");

    const exitPayload = new Uint8Array(4);
    new DataView(exitPayload.buffer).setInt32(0, 0, false);
    ws.receive(encodeMuxFrame(FRAME_EXITED, "t1", exitPayload));
    expect(onExited).toHaveBeenCalledWith(0);

    transport.detach("t1");
  });
});
