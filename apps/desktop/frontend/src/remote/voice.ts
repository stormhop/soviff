import {
  DictationSession,
  setSpeechSource,
} from "../features/voice-input/dictation-session";
import { startCapture } from "../features/voice-input/capture";
import { parseWords } from "../features/voice-input/words";

const prefix = "voice-";
const cacheName = prefix + import.meta.env.VITE_SPEECH_VERSION;
const required = ["engine-relaxed", "model", "voice-activity"];
const address = (name: string) => `/speech/${name}.bin`;

async function load(name: string) {
  const cache = await caches.open(cacheName);
  const saved = await cache.match(address(name));
  if (saved) return saved;
  const response = await fetch(address(name));
  if (response.ok) await cache.put(address(name), response.clone());
  return response;
}
setSpeechSource(load);

export async function speechDownloaded() {
  const cache = await caches.open(cacheName);
  const found = await Promise.all(
    required.map((name) => cache.match(address(name))),
  );
  return found.every(Boolean);
}

export async function downloadSpeech(
  progress: (share: number) => void,
  signal: AbortSignal,
) {
  for (const name of await caches.keys())
    if (name.startsWith(prefix) && name !== cacheName)
      await caches.delete(name);
  const cache = await caches.open(cacheName);
  const responses = await Promise.all(
    required.map(async (name) => {
      const response =
        (await cache.match(address(name))) ||
        (await fetch(address(name), { signal }));
      if (!response.ok || !response.body) throw new Error("download");
      return { name, body: response.body, headers: response.headers };
    }),
  );
  const total = responses.reduce(
    (sum, { headers }) => sum + Number(headers.get("Content-Length") || 0),
    0,
  );
  let received = 0;
  for (const { name, body } of responses) {
    const parts: Uint8Array<ArrayBuffer>[] = [];
    const reader = body.getReader();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.length;
      received += value.length;
      if (total) progress(Math.min(1, received / total));
    }
    await cache.put(
      address(name),
      new Response(new Blob(parts), {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Length": String(size),
        },
      }),
    );
  }
}

export function listen({
  context,
  language,
  onText,
  onLevel,
  onError,
}: {
  context: AudioContext;
  language: string;
  onText: (text: string) => void;
  onLevel: (level: number) => void;
  onError: (error: Error) => void;
}) {
  let over = false;
  let release = () => {};
  const fail = (error: Error) => {
    if (over) return;
    over = true;
    release();
    session.cancel();
    onError(error);
  };
  const session = new DictationSession({
    language,
    terms: parseWords("", language).terms,
    onText,
    onError: fail,
  });
  const started = startCapture({
    context,
    microphone: "default",
    onSamples: (samples) => session.push(samples),
    onLevel,
    onLost: () => fail(new Error("lost")),
  }).then((capture) => {
    release = capture.stop;
    if (over) release();
  });
  started.catch((error: Error) => fail(error));
  return {
    started,
    async finish() {
      over = true;
      release();
      return session.finish();
    },
    cancel() {
      over = true;
      release();
      session.cancel();
    },
  };
}
