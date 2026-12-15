import { expect, it } from "vitest";
import type { Item } from "../../../entities/session/model/types";
import { attachmentImage, chatImages, markdownImage } from "./chat-images";

function message(id: string, kind: string, payload: unknown): Item {
  return { id, kind, payload, turnId: "turn", status: "completed" };
}

it("keeps image order across messages and identifies repeated images by their Markdown offsets", () => {
  const text = [
    "![First](<./two words.png>) and ![Second](<./two words.png>)",
    "",
    "![Reference][shot]",
    "",
    "[shot]: file:///tmp/review.png",
    "",
    "[![Badge](https://example.org/badge.svg?v=2)](https://example.org)",
  ].join("\n");
  const images = chatImages([
    message("prompt", "user_message", { attachments: [
      { kind: "file", path: "README.md" },
      { kind: "image", content: "AA==", label: "shot.png" },
      { kind: "file", mimeType: "image/jpeg", path: "/tmp/large.jpg" },
    ] }),
    message("reply", "assistant_message", { text }),
  ]);
  expect(images.map(image => image.name)).toEqual([
    "shot.png", "large.jpg", "two words.png", "two words.png", "review.png", "badge.svg",
  ]);
  expect(images[0]).toMatchObject({ itemId: "prompt", index: 1, src: "data:image/png;base64,AA==" });
  expect(images[1].path).toBe("/tmp/large.jpg");
  expect(images[2]).toMatchObject({ itemId: "reply", index: 0, path: "./two%20words.png" });
  expect(images[3].index).toBe(text.indexOf("![Second]"));
  expect(images[4].path).toBe("file:///tmp/review.png");
  expect(images[5].src).toBe("https://example.org/badge.svg?v=2");
});

it("ignores fenced and inline examples, non-image links and unsupported sources", () => {
  const text = [
    "[Doc](doc.md) `![Example](inline.png)`",
    "",
    "```md",
    "![Example](example.png)",
    "```",
    "",
    "![Bad](javascript:alert) ![Data](data:image/png;base64,AA==)",
  ].join("\n");
  expect(chatImages([message("reply", "assistant_message", { text })])).toEqual([]);
  expect(attachmentImage("prompt", 0, { kind: "file", mimeType: "text/plain", path: "/tmp/a.png" })).toBeUndefined();
  expect(markdownImage("reply", 0, "mailto:user@example.org")).toBeUndefined();
  expect(markdownImage("reply", 0, "//example.org/image")).toBeUndefined();
});

it("includes image-only responses and keeps gallery positions after file citations", () => {
  const attachment = { kind: "image", content: "AA==", mimeType: "image/png" };
  const images = chatImages([
    message("inline", "assistant_message", { attachments: [attachment] }),
    message("mixed", "assistant_message", {
      text: ':codex-file-citation{path="/tmp/report.pdf" purpose="output"}\n\n![chart](chart.png)',
    }),
  ]);
  expect(images).toHaveLength(2);
  expect(images[0]).toMatchObject({ itemId: "inline", src: "data:image/png;base64,AA==" });
  expect(images[1]).toMatchObject({ itemId: "mixed", path: "chart.png", index: "[report.pdf](</tmp/report.pdf>)\n\n".length });
});
