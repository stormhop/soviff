type Exports = {
  memory: WebAssembly.Memory;
  tinyasr_alloc: (size: number) => number;
  tinyasr_dealloc: (pointer: number, size: number) => void;
  tinyasr_clock: () => number;
  tinyasr_load: (model: number, modelSize: number, voice: number, voiceSize: number, error: number, errorSize: number) => number;
  tinyasr_session_new: (models: number, language: number, clock: number, beam: number, lowPower: number, error: number, errorSize: number) => number;
  tinyasr_session_set_context: (session: number, title: number, description: number, caption: number, score: number) => void;
  tinyasr_session_push: (session: number, samples: number, count: number) => number;
  tinyasr_session_finish: (session: number) => number;
  tinyasr_session_free: (session: number) => void;
};

type Word = { text: string };
type Event =
  | { type: "commit" | "replace"; words: Word[] }
  | { type: "partial"; open: Word[]; tail: Word[] }
  | { type: "eou" };

export type SpeechAssets = { engine: BufferSource; model: Uint8Array; voiceActivity: Uint8Array };
export type Recognition = { push: (samples: Float32Array) => string; finish: () => string; close: () => void };

const errorSize = 512;
const edge = new Float32Array(16_000 * 0.4);
const termWeight = 3;

export function createTranscript() {
  let committed: Word[] = [];
  let open: Word[] = [];
  return {
    apply(events: Event[]) {
      for (const event of events) {
        if (event.type === "commit") {
          committed.push(...event.words);
          open = [];
        } else if (event.type === "replace") {
          committed = event.words;
          open = [];
        } else if (event.type === "partial") open = [...event.open, ...event.tail];
      }
    },
    text: () => [...committed, ...open].map((word) => word.text).join(" ").replace(/\s+/g, " ").replace(/(?:\.{3}|…)$/, "").trim(),
  };
}

export async function createRecognizer({ engine, model, voiceActivity }: SpeechAssets) {
  const compiled = await WebAssembly.compile(engine);
  const instance = await WebAssembly.instantiate(compiled, { env: { now: () => performance.now() / 1000 } });
  const wasm = instance.exports as unknown as Exports;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const hold = <Result>(data: Uint8Array, use: (pointer: number) => Result) => {
    const pointer = wasm.tinyasr_alloc(data.length);
    new Uint8Array(wasm.memory.buffer).set(data, pointer);
    try {
      return use(pointer);
    } finally {
      wasm.tinyasr_dealloc(pointer, data.length);
    }
  };
  const holdText = <Result>(text: string, use: (pointer: number) => Result) => hold(encoder.encode(text + "\0"), use);
  const read = (pointer: number) => {
    if (!pointer) return "";
    const memory = new Uint8Array(wasm.memory.buffer);
    return decoder.decode(memory.slice(pointer, memory.indexOf(0, pointer)));
  };
  const required = (create: (error: number) => number) => hold(new Uint8Array(errorSize), (error) => {
    const pointer = create(error);
    if (!pointer) throw new Error(read(error) || "Could not start speech recognition");
    return pointer;
  });

  const models = required((error) => hold(model, (modelPointer) => hold(voiceActivity, (voicePointer) =>
    wasm.tinyasr_load(modelPointer, model.length, voicePointer, voiceActivity.length, error, errorSize))));

  return (language: string, terms: readonly string[]): Recognition => {
    let session = required((error) => holdText(language, (pointer) =>
      wasm.tinyasr_session_new(models, pointer, wasm.tinyasr_clock(), 0, 0, error, errorSize)));
    if (terms.length) holdText(terms.join(", "), (pointer) => wasm.tinyasr_session_set_context(session, pointer, 0, 0, termWeight));
    const transcript = createTranscript();
    const push = (samples: Float32Array) => {
      if (!session || !samples.length) return transcript.text();
      const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
      transcript.apply(JSON.parse(hold(bytes, (pointer) => read(wasm.tinyasr_session_push(session, pointer, samples.length))) || "[]"));
      return transcript.text();
    };
    const close = () => {
      if (session) wasm.tinyasr_session_free(session);
      session = 0;
    };
    push(edge);
    return {
      push,
      close,
      finish() {
        push(edge);
        if (session) transcript.apply(JSON.parse(read(wasm.tinyasr_session_finish(session)) || "[]"));
        close();
        return transcript.text();
      },
    };
  };
}
