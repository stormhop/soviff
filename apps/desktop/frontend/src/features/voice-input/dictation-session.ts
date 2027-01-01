import type { EngineReply, EngineRequest } from "./engine.worker";
import type { SpeechAssets } from "./recognizer";

const idleTime = 5 * 60_000;
let engine: { worker: Worker; ready: Promise<void> } | undefined;
let idle = 0;
let lastId = 0;
let active: DictationSession | undefined;

let source = (name: string): Promise<Response> => fetch(`/speech/${name}.bin`);

export function setSpeechSource(load: typeof source) {
  source = load;
}

async function asset(name: string, packed = false) {
  const response = await source(name);
  if (!response.ok || !response.body) throw new Error("Could not load speech recognition");
  const body = packed ? response.body.pipeThrough(new DecompressionStream("gzip")) : response.body;
  return new Uint8Array(await new Response(body).arrayBuffer());
}

async function loadAssets(): Promise<SpeechAssets> {
  const [relaxed, model, voiceActivity] = await Promise.all([asset("engine-relaxed"), asset("model", true), asset("voice-activity", true)]);
  return { engine: WebAssembly.validate(relaxed) ? relaxed : await asset("engine"), model, voiceActivity };
}

function release() {
  window.clearTimeout(idle);
  engine?.worker.terminate();
  engine = undefined;
}

function openEngine() {
  if (engine) return engine;
  const created = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  const fail = (error: Error) => {
    if (engine?.worker !== created) return;
    release();
    active?.fail(error);
  };
  created.onmessage = ({ data }: MessageEvent<EngineReply>) => {
    if (data.type === "error") fail(new Error(data.message));
    else active?.receive(data);
  };
  created.onerror = (event) => fail(new Error(event.message || "Speech recognition stopped"));
  const ready = loadAssets().then((assets) =>
    created.postMessage({ type: "load", assets } satisfies EngineRequest, [assets.model.buffer as ArrayBuffer, assets.voiceActivity.buffer as ArrayBuffer]));
  engine = { worker: created, ready };
  return engine;
}

export class DictationSession {
  text = "";
  private id = ++lastId;
  private closed = false;
  private ready: Promise<void>;
  private pending: Float32Array[] = [];
  private worker: Worker;
  private settle: ((text: string) => void) | undefined;

  constructor({ language, terms, onText, onError }: { language: string; terms: string[]; onText: (text: string) => void; onError: (error: Error) => void }) {
    active?.cancel();
    active = this;
    window.clearTimeout(idle);
    this.onText = onText;
    this.onError = onError;
    const opened = openEngine();
    this.worker = opened.worker;
    this.ready = opened.ready.then(() => {
      if (this.closed) return;
      this.send({ type: "start", id: this.id, language, terms });
      for (const samples of this.pending.splice(0)) this.send({ type: "audio", id: this.id, samples });
      this.started = true;
    }).catch((error: unknown) => {
      if (engine === opened) release();
      this.fail(error instanceof Error ? error : new Error(String(error)));
    });
  }

  private started = false;
  private onText: (text: string) => void;
  private onError: (error: Error) => void;

  private send(message: EngineRequest) {
    this.worker.postMessage(message);
  }

  push(samples: Float32Array) {
    if (this.closed) return;
    if (this.started) this.send({ type: "audio", id: this.id, samples });
    else this.pending.push(samples);
  }

  async finish() {
    await this.ready;
    if (this.closed) return this.text;
    return new Promise<string>((resolve) => {
      this.settle = resolve;
      this.send({ type: "finish", id: this.id });
    });
  }

  cancel() {
    if (this.closed) return;
    if (this.started) this.send({ type: "cancel", id: this.id });
    this.close();
  }

  receive(reply: Exclude<EngineReply, { type: "error" }>) {
    if (this.closed || reply.id !== this.id) return;
    this.text = reply.text;
    if (reply.type === "done") this.close();
    else this.onText(reply.text);
  }

  fail(error: Error) {
    if (this.closed) return;
    this.close();
    this.onError(error);
  }

  private close() {
    this.closed = true;
    this.settle?.(this.text);
    if (active !== this) return;
    active = undefined;
    window.clearTimeout(idle);
    idle = window.setTimeout(release, idleTime);
  }
}
