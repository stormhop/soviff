import type { RegexEngine } from "shiki/core";
import wasm from "shiki/onig.wasm?url";

export async function createSyntaxEngine(): Promise<RegexEngine> {
  try {
    const response = await fetch(wasm);
    if (!response.ok) throw new Error(response.statusText);
    const { createOnigurumaEngine } = await import("shiki/engine/oniguruma");
    return await createOnigurumaEngine(await response.arrayBuffer());
  } catch {
    const { createJavaScriptRegexEngine } = await import("shiki/engine/javascript");
    return createJavaScriptRegexEngine({ forgiving: true });
  }
}
