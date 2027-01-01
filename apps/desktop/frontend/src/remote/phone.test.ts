import { describe, expect, it, vi } from "vitest";

vi.mock("/secure.js", () => ({ remoteFetch: vi.fn(), deadline: vi.fn() }));

import { fitted, isPhoto } from "./attachments";
import { joinSpeech } from "./Dictation";
import { encodeKey } from "./notifications";

describe("phone attachments", () => {
  it("fits photos into the limit without enlarging or losing the smaller side", () => {
    expect(fitted(4032, 3024, 2048)).toEqual([2048, 1536]);
    expect(fitted(800, 600, 2048)).toEqual([800, 600]);
    expect(fitted(10000, 2, 960)).toEqual([960, 1]);
  });

  it("recognizes iPhone photos without a type and leaves animations alone", () => {
    expect(isPhoto({ name: "IMG_1.HEIC", type: "" })).toBe(true);
    expect(isPhoto({ name: "photo", type: "image/heif" })).toBe(true);
    expect(isPhoto({ name: "a.gif", type: "image/gif" })).toBe(false);
    expect(isPhoto({ name: "a.svg", type: "image/svg+xml" })).toBe(false);
  });
});

describe("phone dictation", () => {
  it("adds speech after the existing text", () => {
    expect(joinSpeech("Fix", "the tests")).toBe("Fix the tests");
    expect(joinSpeech("Fix\n", "the tests")).toBe("Fix\nthe tests");
    expect(joinSpeech("", "Fix")).toBe("Fix");
    expect(joinSpeech("Fix", "")).toBe("Fix");
  });
});

describe("push keys", () => {
  it("uses unpadded base64url", () => {
    expect(encodeKey(new Uint8Array([251, 255, 254, 0]).buffer)).toBe("-__-AA");
    expect(encodeKey(null)).toBe("");
  });
});
