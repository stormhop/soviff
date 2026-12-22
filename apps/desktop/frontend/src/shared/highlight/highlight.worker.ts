import { tokenizeWithShiki } from "./engine";
import type { HighlightRequest, HighlightResponse } from "./types";

self.onmessage = async (event: MessageEvent<HighlightRequest>) => {
  const { id, code, lang, themes } = event.data;
  try {
    const lines = await tokenizeWithShiki(code, lang, themes);
    const response: HighlightResponse = { id, lines };
    self.postMessage(response);
  } catch (error) {
    const response: HighlightResponse = {
      id,
      error: error instanceof Error ? error.message : String(error),
    };
    self.postMessage(response);
  }
};
