import { expect, it } from "vitest";
import { uniqueAttachment } from "./attachments";
import {
  compactAttachment,
  needsDraftContent,
  sendableAttachment,
} from "../../../../entities/session/model/draft-storage";

it("keeps duplicate names distinct without changing their inline content", () => {
  const file = { kind: "file", label: "config.json", path: "config.json", content: "client" };
  const second = uniqueAttachment({ ...file, content: "server" }, [file]);
  expect(second).toEqual({ ...file, label: "config (2).json", path: "config (2).json", content: "server" });
  expect(uniqueAttachment(file, [file, second]).label).toBe("config (3).json");
  const dot = { ...file, path: ".env", label: ".env" };
  expect(uniqueAttachment(dot, [dot]).path).toBe(".env (2)");
});

it("leaves real file paths intact and keeps duplicate images separate", () => {
  const stored = { kind: "file", path: "/tmp/a/config.json", label: "config.json" };
  expect(uniqueAttachment(stored, [stored])).toBe(stored);
  const image = { kind: "image", label: "image.png", content: "data" };
  expect(uniqueAttachment(image, [image])).toEqual({ ...image, label: "image (2).png" });
});

it("stores only attachment references in draft metadata and only content in the message", () => {
  const image = { kind: "image", label: "photo.png", content: "pixels" };
  const cached = { ...image, draftKey: "photo" };
  const metadata = JSON.parse(JSON.stringify(compactAttachment(cached)));
  expect(metadata).toEqual({ kind: "image", label: "photo.png", draftKey: "photo" });
  expect(needsDraftContent(metadata)).toBe(true);
  expect(needsDraftContent(cached)).toBe(false);
  expect(sendableAttachment(cached)).toEqual(image);
  expect(compactAttachment(image)).toBe(image);
  expect(needsDraftContent(image)).toBe(false);
});
