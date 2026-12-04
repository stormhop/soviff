import { describe, expect, it } from "vitest";
import { modelPickerModels } from "./model-picker";
import type { Provider } from "../../../../entities/provider/model/types";

const provider = (id: string, kind = "codex"): Provider => ({
  id,
  name: id,
  kind,
  binary: id,
  model: "",
  baseURL: "",
  keyEnv: "",
  ready: true,
});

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
      modelPickerModels([provider("codex")], { codex: models }, "codex", defaultModel);
    const current = picker("gpt-6.2-astra");
    expect(current.featuredModels).toEqual(["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra", "gpt-6-luna"]);
    expect(current.otherModels.map((model) => model.id)).toEqual([
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-5.6-luna",
    ]);
    expect(picker("gpt-5.6-luna").featuredModels).toContain("gpt-5.6-luna");
  });

  it("keeps four featured models and puts remaining providers and models in Other models", () => {
    const providers = [provider("codex"), provider("claude", "claude"), provider("shell", "cli")];
    const result = modelPickerModels(
      providers,
      {
        codex: ["one", "two", "three", "four", "five"],
        claude: ["opus", "sonnet"],
        shell: ["default"],
      },
      "codex",
    );

    expect(result.visibleProviders.map((item) => item.id)).toEqual(["codex", "claude", "shell"]);
    expect(result.featuredModels).toEqual(["one", "two", "three", "four"]);
    expect(result.otherModels.map((item) => [item.provider.id, item.id])).toEqual([
      ["codex", "five"],
      ["claude", "opus"],
      ["claude", "sonnet"],
      ["shell", "default"],
    ]);
  });

  it("keeps the active model available when it belongs to another agent", () => {
    const result = modelPickerModels(
      [provider("codex"), provider("claude", "claude")],
      {
        codex: ["one", "two"],
        claude: ["opus"],
      },
      "claude",
    );

    expect(result.activeProvider?.id).toBe("claude");
    expect(result.featuredModels).toEqual(["opus"]);
    expect(result.otherModels.map((item) => [item.provider.id, item.id])).toEqual([
      ["codex", "one"],
      ["codex", "two"],
    ]);
  });
});
