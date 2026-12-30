import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createRecognizer, createTranscript } from "./recognizer";
import { createResampler, speechRate } from "./resampler";
import { applyReplacements, parseWords } from "./words";

const words = (text: string) => text.split(" ").map((item) => ({ text: item }));
const assets = new URL("../../../public/speech/", import.meta.url);

describe("resampler", () => {
  it("keeps speech, removes frequencies above the target range and does not depend on block size", () => {
    for (const rate of [48_000, 44_100, 16_000]) {
      const wave = (hertz: number) => Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * hertz * i) / rate) * 0.5);
      const peak = (values: Float32Array) => Math.max(...values.slice(2000, -2000));
      const run = (samples: Float32Array, block: number) => {
        const resample = createResampler(rate);
        const out: number[] = [];
        for (let i = 0; i < samples.length; i += block) out.push(...resample(samples.slice(i, i + block)));
        return Float32Array.from(out);
      };
      const speech = run(wave(1000), 2048);
      expect(Math.abs(speech.length - speechRate)).toBeLessThan(60);
      expect(peak(speech)).toBeCloseTo(0.5, 1);
      const other = run(wave(1000), 311);
      expect(Math.max(...speech.slice(0, 15_000).map((value, i) => Math.abs(value - other[i])))).toBeLessThan(1e-5);
      if (rate > 40_000) expect(peak(run(wave(12_000), 2048))).toBeLessThan(0.01);
    }
  });
});

describe("transcript", () => {
  it("keeps committed words, rewrites the open ones and drops the cut-off mark", () => {
    const transcript = createTranscript();
    transcript.apply([{ type: "partial", open: words("Fix the"), tail: words("text") }]);
    expect(transcript.text()).toBe("Fix the text");
    transcript.apply([{ type: "commit", words: words("Fix the tests.") }, { type: "eou" }, { type: "partial", open: words("Then run..."), tail: [] }]);
    expect(transcript.text()).toBe("Fix the tests. Then run");
    transcript.apply([{ type: "replace", words: words("Fix tests. Then run") }]);
    expect(transcript.text()).toBe("Fix tests. Then run");
  });
});

describe("words", () => {
  it("puts the user's terms first and reads replacements", () => {
    const { terms, replacements } = parseWords("Soviff\n\n ребейз = rebase \npull=PR", "ru");
    expect(terms.slice(0, 3)).toEqual(["Soviff", "ребейз", "pull"]);
    expect(terms).toContain("пул реквест");
    expect(terms.filter((term) => term === "ребейз")).toHaveLength(1);
    expect(replacements).toEqual([{ from: "ребейз", to: "rebase" }, { from: "pull", to: "PR" }]);
  });

  it("replaces whole words and phrases in any case", () => {
    const { replacements } = parseWords("ребейз = rebase\nпул реквест = PR\na.b = c", "en");
    expect(applyReplacements("Сделай Ребейз, открой пул  реквест и ребейзни.", replacements)).toBe("Сделай rebase, открой PR и ребейзни.");
    expect(applyReplacements("a.b axb", replacements)).toBe("c axb");
  });
});

describe("recognizer", () => {
  it.skipIf(!existsSync(new URL("model.bin", assets)))("loads the bundled model, stays silent on silence and rejects an unknown language", async () => {
    const file = (name: string) => new Uint8Array(readFileSync(new URL(name, assets)));
    const recognize = await createRecognizer({
      engine: file("engine.bin"),
      model: new Uint8Array(gunzipSync(file("model.bin"))),
      voiceActivity: new Uint8Array(gunzipSync(file("voice-activity.bin"))),
    });
    for (const language of ["ru", "en", "uk"]) {
      const session = recognize(language, ["rebase"]);
      session.push(new Float32Array(speechRate));
      expect(session.finish()).toBe("");
    }
    expect(() => recognize("xx", [])).toThrow(/does not have the language/);
  });
});
