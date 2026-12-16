import { describe, expect, it } from "vitest";
import { isAbsoluteFilePath, normalizeFilePath, portablePath } from "./local-path";
import { parseFileLinks, resolveTerminalFilePath } from "../../widgets/terminal-pane/links";
import { parseOsc7Cwd } from "../../widgets/terminal-pane/protocols";

describe("local paths", () => {
  it("preserves the root for drives, network shares and POSIX volumes", () => {
    expect(normalizeFilePath("C:\\repo\\..\\..\\lib")).toBe("C:/lib");
    expect(normalizeFilePath("\\\\server\\share\\..\\src\\file.go")).toBe("//server/share/src/file.go");
    expect(normalizeFilePath("/repo/dir\\name.md")).toBe("/repo/dir\\name.md");
    expect(portablePath("/C:/repo/doc")).toBe("C:/repo/doc");
    expect(isAbsoluteFilePath("C:main.go")).toBe(false);
    expect(isAbsoluteFilePath("https://example.test/")).toBe(false);
  });

  it("opens terminal paths with drive letters and line numbers", () => {
    const file = "C:\\Мой проект\\src\\main.go";
    expect(parseFileLinks(file + ":12:3")[0]).toMatchObject({path: file, line: 12, column: 3});
    expect(resolveTerminalFilePath(file, "c:\\Мой проект", undefined)).toBe("src/main.go");
    expect(resolveTerminalFilePath("..\\readme.md", "C:\\repo", "C:\\repo\\src")).toBe("readme.md");
    expect(parseOsc7Cwd("file:///C:/My%20project")).toBe("C:/My project");
  });
});
