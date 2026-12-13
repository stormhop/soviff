import { describe, expect, it } from "vitest";
import { fileDiffEntity, fileDiffScopeLabel, parseFileDiffEntity } from "./file-diff-entity";

describe("file diff entity", () => {
  it("round-trips scope and path", () => {
    const entity = fileDiffEntity("diff:unstaged", "src/a b/c.ts");
    expect(entity).toBe("file:diff:unstaged::src/a b/c.ts");
    expect(parseFileDiffEntity(entity)).toEqual({ scope: "diff:unstaged", path: "src/a b/c.ts" });
    expect(parseFileDiffEntity(fileDiffEntity("diff:commit:abc123", "x.go"))).toEqual({ scope: "diff:commit:abc123", path: "x.go" });
  });

  it("rejects other diff tabs", () => {
    expect(parseFileDiffEntity("diff:working")).toBeNull();
    expect(parseFileDiffEntity("src/a.ts")).toBeNull();
    expect(parseFileDiffEntity("file:::a.ts")).toBeNull();
    expect(parseFileDiffEntity("file:other::a.ts")).toBeNull();
  });

  it("labels the comparison", () => {
    expect(fileDiffScopeLabel("diff:staged")).toBe("Staged");
    expect(fileDiffScopeLabel("diff:branch:origin/main")).toBe("vs main");
    expect(fileDiffScopeLabel("diff:commit:0a14ab3f0000")).toBe("0a14ab3");
    expect(fileDiffScopeLabel("diff:unstaged")).toBe("Working tree");
    expect(fileDiffScopeLabel("diff:submodule:lib:diff:staged")).toBe("Staged");
    expect(fileDiffScopeLabel("diff:range:0123456789..abcdef1234")).toBe("0123456..abcdef1");
  });
});
