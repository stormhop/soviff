import { expect, it } from "vitest";
import { joinRanges, matchTerm, queryTerms } from "./fuzzy";

it("scores whole words above prefixes, fragments, initials and typos", () => {
  const score = (text: string, term: string) => matchTerm(text, term)?.score ?? 0;
  const order = [
    score("git", "git"),
    score("open git", "git"),
    score("github", "git"),
    score("digit", "git"),
    score("Go Into Tab", "git"),
  ];
  expect(order).toEqual([...order].sort((a, b) => b - a));
  expect(new Set(order).size).toBe(5);
  expect(score("Keyboard", "keybaord")).toBeGreaterThan(0);
  expect(score("Keyboard", "mouse")).toBe(0);
  expect(score("Port 8080", "8081")).toBe(0);
});
it("finds camel-case words and maps accents back to the source text", () => {
  expect(matchTerm("openWorkspace", "work")?.ranges).toEqual([{ start: 4, end: 8 }]);
  expect(matchTerm("Café menu", "cafe")?.ranges).toEqual([{ start: 0, end: 4 }]);
  expect(matchTerm("🦉 Совиный чат", "чат")?.ranges).toEqual([{ start: 11, end: 14 }]);
});
it("splits queries and merges highlights", () => {
  expect(queryTerms("  Fix  Résumé fix ")).toEqual(["fix", "resume"]);
  expect(joinRanges([{ start: 4, end: 6 }, { start: 0, end: 2 }, { start: 1, end: 4 }])).toEqual([{ start: 0, end: 6 }]);
});
