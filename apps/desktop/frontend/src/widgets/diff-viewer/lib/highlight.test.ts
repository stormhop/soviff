import { describe, expect, it } from "vitest";
import type { Line } from "../../../entities/diff/model/types";
import { buildSplitPairs } from "./highlight";

const oldLine: Line = { kind: "delete", old: 1, new: 0, text: "old" };
const newLine: Line = { kind: "add", old: 0, new: 1, text: "new" };

describe("split diff", () => {
  it("pairs removed and added lines", () => {
    expect(buildSplitPairs([oldLine, newLine])).toEqual([[oldLine, newLine]]);
  });
  it("keeps an unpaired deletion on the left", () => {
    expect(buildSplitPairs([oldLine])).toEqual([[oldLine, null]]);
  });
  it("keeps an unpaired addition on the right", () => {
    expect(buildSplitPairs([newLine])).toEqual([[null, newLine]]);
  });
});
