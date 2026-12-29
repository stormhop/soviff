import { expect, it } from "vitest";
import { appThemes } from "../../shared/lib/app-themes";
import { loadCodeTheme } from "../../shared/highlight/themes";
import { buildMonacoThemeData } from "./monaco-theme";
import { mapScopesToTokenType, SEMANTIC_TOKEN_TYPES } from "./monaco-semantic-legend";

const surface = { bg: "#1e1e2e", fg: "#cdd6f4", hint: "#6c7086", card: "#181825", border: "#313244", accent: "#45475a", added: "#a6e3a1", removed: "#ee8fa9" };

it("colours Markdown headings and inline code in every theme", async () => {
  expect(appThemes.length).toBeGreaterThan(0);
  for (const { id } of appThemes) {
    const { rules } = buildMonacoThemeData(id, surface, "dark", await loadCodeTheme(id));
    for (const token of ["markup.heading", "markup.inline.raw"]) {
      expect(rules.find((rule) => rule.token === token)?.foreground, `${id} ${token}`).toBeTruthy();
    }
    expect(rules.find((rule) => rule.token === "keyword.table")?.foreground).toBe("cdd6f4");
  }
});

it("keeps brackets inside a heading in the heading colour", () => {
  const type = (...scopes: string[]) => SEMANTIC_TOKEN_TYPES[mapScopesToTokenType(["text.html.markdown", ...scopes])];
  const heading = ["markup.heading.markdown", "heading.1.markdown", "entity.name.section.markdown"];
  expect(type(...heading, "meta.link.reference.markdown", "string.other.link.title.markdown")).toBe("markup.heading");
  expect(type(...heading, "markup.inline.raw.string.markdown")).toBe("markup.inline.raw");
  expect(type("meta.paragraph.markdown", "string.other.link.title.markdown")).toBe("string");
});
