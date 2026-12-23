import { expect, it } from "vitest";
import { workspaceLabel } from "./workspace-name";

const label = (displayName: string, path: string, isMain = false) => workspaceLabel({ displayName, path, isMain }, "cicd");

it("adds the parent folder only when a worktree is named like its project", () => {
  expect(label("cicd", "/Users/me/Projects/EFA-3135/cicd")).toBe("EFA-3135/cicd");
  expect(label("cicd", "C:\\work\\EFA-3135\\cicd")).toBe("EFA-3135/cicd");
  expect(label("cicd", "/Users/me/cicd", true)).toBe("cicd");
  expect(label("retry", "/Users/me/retry")).toBe("retry");
  expect(label("cicd", "/Users/me/retry")).toBe("cicd");
});
