import { createRecognizer, type Recognition, type SpeechAssets } from "./recognizer";

export type EngineRequest =
  | { type: "load"; assets: SpeechAssets }
  | { type: "start"; id: number; language: string; terms: string[] }
  | { type: "audio"; id: number; samples: Float32Array }
  | { type: "finish" | "cancel"; id: number };
export type EngineReply = { type: "text" | "done"; id: number; text: string } | { type: "error"; message: string };

let recognizer: ReturnType<typeof createRecognizer> | undefined;
let current: { id: number; recognition: Recognition; text: string } | undefined;
let queue = Promise.resolve();
const reply = (message: EngineReply) => postMessage(message);

async function handle(request: EngineRequest) {
  if (request.type === "load") {
    recognizer = createRecognizer(request.assets);
    await recognizer;
    return;
  }
  if (request.type === "start") {
    current?.recognition.close();
    current = undefined;
    const start = await recognizer;
    if (start) current = { id: request.id, recognition: start(request.language, request.terms), text: "" };
    return;
  }
  if (current?.id !== request.id) return;
  if (request.type === "audio") {
    const text = current.recognition.push(request.samples);
    if (text !== current.text) reply({ type: "text", id: request.id, text });
    current.text = text;
    return;
  }
  const { recognition } = current;
  current = undefined;
  if (request.type === "finish") reply({ type: "done", id: request.id, text: recognition.finish() });
  else recognition.close();
}

addEventListener("message", ({ data }: MessageEvent<EngineRequest>) => {
  queue = queue.then(() => handle(data)).catch((error: unknown) => {
    current = undefined;
    reply({ type: "error", message: error instanceof Error ? error.message : String(error) });
  });
});
