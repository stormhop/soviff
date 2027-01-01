import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Plugin } from "vite";

const source = "https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/";
const files = {
  "model.bin": ["models/en-ru-uk.tzf.gz", "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53"],
  "voice-activity.bin": ["models/silero_vad.onnx.gz", "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13"],
  "engine.bin": ["web/tinyasr.wasm", "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7"],
  "engine-relaxed.bin": ["web/tinyasr-relaxed.wasm", "02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d"],
};
export const speechVersion = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 12);
const directory = new URL("../public/speech/", import.meta.url);

async function fetchSpeechAssets() {
  await Promise.all(Object.entries(files).map(async ([name, [path, digest]]) => {
    const target = new URL(name, directory);
    const valid = (data: Uint8Array) => createHash("sha256").update(data).digest("hex") === digest;
    if (existsSync(target) && valid(readFileSync(target))) return;
    const response = await fetch(source + path);
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    const data = new Uint8Array(await response.arrayBuffer());
    if (!valid(data)) throw new Error(`${path} does not match its checksum`);
    const pending = new URL(`${name}.${process.pid}`, directory);
    writeFileSync(pending, data);
    renameSync(pending, target);
  }));
}

export function speechAssets(): Plugin {
  return { name: "speech-assets", configResolved: ({ command, mode }) => command === "build" || mode === "development" ? fetchSpeechAssets() : undefined };
}
