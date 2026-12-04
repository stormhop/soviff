import { expect, it } from "vitest";
import { fileQuery, searchFiles } from "./search";
it("searches subsequences, prefers filenames and resolves the final line suffix", () => {
  expect(fileQuery("src/a:b.ts:42")).toEqual({ text: "src/a:b.ts", line: 42 });
  expect(
    searchFiles(
      ["jump/results.ts", "widgets/JumpPalette.tsx", "index.js"],
      "jmp:42",
      [],
    ),
  ).toEqual(["widgets/JumpPalette.tsx", "jump/results.ts"]);
});
it("uses recency for equivalent matches and empty input", () => {
  for (const q of ["", "main"])
    expect(searchFiles(["a/main.ts", "b/main.ts"], q, ["b/main.ts"])[0]).toBe(
      "b/main.ts",
    );
});
