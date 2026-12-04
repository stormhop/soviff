import { describe, expect, it } from "vitest";
import { linkedSource } from "./linked-source";

describe("Smart source", () => {
  it.each([
    ["https://github.com/acme/demo/pull/42", "#42"],
    ["https://gitlab.example/acme/group/demo/-/merge_requests/6", "!6"],
    ["https://linear.app/acme/issue/dev-18/fix", "DEV-18"],
    ["https://work.atlassian.net/browse/APP-12", "APP-12"],
  ])("recognizes %s", (url, id) => expect(linkedSource(url)).toBe(id));
  it.each([
    "fix selection",
    "http://example.test",
    "https://example.test/issues/17",
  ])("retains %s as a name", (value) =>
    expect(linkedSource(value)).toBeUndefined(),
  );
});
