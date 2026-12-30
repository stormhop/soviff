import { describe, expect, it } from "vitest";
import { chatImages } from "../../images/chat-images";
import type { Item } from "../../../../entities/session/model/types";
import { providerMarkdown, visualizationPath, withoutVisualizations } from "./provider-markdown";
import { visualizationMessage } from "./visualization-frame";

const marker = (value: object) => `\uE200visualize\uE202${JSON.stringify(value)}\uE201`;
const target = (text: string) => visualizationPath(/<(soviff-visualization:[^>]*)>/.exec(text)?.[1] ?? "");

describe("Codex visualizations", () => {
  it("turns a marker into one inline block and keeps the lines around it", () => {
    for (const path of ["/tmp/База (1)/_a_*b*.html", "C:\\Users\\me\\chart.html"]) {
      const text = `Before\n${marker({ path, mode: "wide", title: "Wait [ms]" })}\n\nAfter`;
      const result = providerMarkdown(text).text;
      expect(target(result)).toBe(path);
      expect(result.split("\n")).toHaveLength(4);
      expect(result).not.toMatch(/[\uE200-\uE202]/);
    }
  });

  it("leaves code and broken markers alone", () => {
    const code = "```\n" + marker({ path: "/tmp/a.html" }) + "\n```";
    expect(providerMarkdown(code).text).toBe(code);
    const broken = "\uE200visualize\uE202{path}\uE201";
    expect(providerMarkdown(broken).text).toBe(broken);
  });

  it("hides an unfinished marker while the answer streams", () => {
    const full = "Chart:\n\n" + marker({ path: "/tmp/a.html" });
    for (let end = 9; end < full.length; end++) expect(providerMarkdown(full.slice(0, end), true).text).toBe("Chart:\n\n");
    expect(target(providerMarkdown(full, true).text)).toBe("/tmp/a.html");
  });

  it("stays out of copied text and the image gallery", () => {
    const text = "Chart\n\n" + marker({ path: "/tmp/a.html" });
    expect(withoutVisualizations(text)).toBe("Chart");
    expect(chatImages([{ id: "a", kind: "assistant_message", payload: { text } } as Item])).toEqual([]);
  });

  it("accepts only bounded size messages from the frame", () => {
    expect(visualizationMessage({ visualization: "size", height: 320 })).toEqual({ height: 320 });
    expect(visualizationMessage({ visualization: "size", height: 1e9 })).toEqual({ height: 4000 });
    expect(visualizationMessage({ visualization: "size", height: 0 })).toBeUndefined();
    expect(visualizationMessage({ height: 20 })).toBeUndefined();
    expect(visualizationMessage({ visualization: "failed" })).toBe("failed");
  });
});
