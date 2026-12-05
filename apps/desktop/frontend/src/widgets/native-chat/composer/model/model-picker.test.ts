import { describe, expect, it } from "vitest";
import { modelPickerModels, modelSearchMatches, modelSearchTerms } from "./model-picker";

describe("modelPickerModels", () => {
  it("features the newest model in each current family and keeps earlier versions accessible", () => {
    const models = [
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-6-luna",
      "gpt-5.6-luna",
    ];
    const picker = (defaultModel: string) =>
      modelPickerModels(models, "codex", { defaultModel });
    const current = picker("gpt-6.2-astra");
    expect([...current.older]).toEqual([
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-5.6-luna",
    ]);
    expect(picker("gpt-5.6-luna").older.has("gpt-5.6-luna")).toBe(false);
  });

  it("shows all Antigravity models at once", () => {
    const models = ["one", "two", "three", "four", "five"];
    expect(modelPickerModels(models, "acp")).toEqual({ older: new Set(), hidden: new Set() });
  });

  it("folds old Claude aliases and hides only proven aliases of the same family", () => {
    const models = ["opus", "opusplan", "sonnet", "claude-opus-5-5", "claude-sonnet-5-5"];
    const { older, hidden } = modelPickerModels(models, "claude", {
      modelOptions: {
        opus: { resolvedModel: "claude-opus-5-5" },
        opusplan: { resolvedModel: "claude-opus-5-5" },
        "claude-opus-5-5": { resolvedModel: "claude-opus-5-5" },
      },
    });
    expect([...older]).toEqual(["opusplan", "sonnet"]);
    expect([...hidden]).toEqual(["opus"]);
  });

  it("matches different separators without conflating model versions", () => {
    const fields = ["claude-opus-5-5", "Claude Opus 5.5", "High accuracy"];
    expect(modelSearchMatches(modelSearchTerms("opus 5.5 accuracy"), fields)).toBe(true);
    expect(modelSearchMatches(modelSearchTerms("opus 5.1"), fields)).toBe(false);
  });
});
