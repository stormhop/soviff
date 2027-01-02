import darkPlus from "@shikijs/themes/dark-plus";
import lightPlus from "@shikijs/themes/light-plus";
import catppuccinMocha from "@shikijs/themes/catppuccin-mocha";
import type { ThemeRegistration } from "shiki/core";
import type { AppTheme } from "../lib/app-themes";
import { mochaPalette as palette } from "../lib/mocha-palette";

const paint = (foreground: string, ...scope: string[]) => ({
  scope,
  settings: { foreground, fontStyle: "" },
});

const headingScopes = [1, 2, 3, 4, 5, 6].flatMap((level) => [
  `heading.${level}.markdown`,
  `heading.${level}.markdown punctuation.definition.heading.markdown`,
]);

function mochaRules() {
  return [
    ...(catppuccinMocha.tokenColors ?? []),
    { scope: ["markup.heading", ...headingScopes], settings: { foreground: "#569cd6", fontStyle: "bold" } },
    { scope: ["markup.bold"], settings: { foreground: "#569cd6", fontStyle: "bold" } },
    { scope: ["markup.italic"], settings: { foreground: palette.foreground, fontStyle: "italic" } },
    paint("#ce9178", "markup.inline.raw", "markup.inline.raw.string.markdown"),
    paint("#6a9955", "markup.quote"),
    paint(palette.magenta, "keyword", "keyword.control", "keyword.operator", "storage.type", "storage.modifier"),
    paint(palette.cyan, "constant.numeric", "constant.language", "constant.language.boolean"),
    paint(palette.blue, "entity.name.function", "support.function"),
    paint(palette.yellow, "entity.name.type", "entity.name.class", "support.type", "support.type.primitive", "support.class.component"),
    paint(palette.red, "entity.name.tag"),
    paint("#9cdcfe", "variable", "variable.parameter", "variable.other.readwrite", "variable.other.property", "meta.object-literal.key"),
    paint("#4fc1ff", "variable.other.constant", "variable.other.enummember"),
    paint("#dcdcdc", "delimiter"),
  ];
}

const flexokiRules = [
  ...(lightPlus.tokenColors ?? []),
  paint("#205ea6", "keyword", "keyword.control", "storage.type", "storage.modifier"),
  paint("#5f5e5a", "comment", "punctuation.definition.comment", "keyword.operator"),
  paint("#1f6f68", "string", "string.quoted", "attribute.value", "meta.embedded.assembly"),
  paint("#5e409d", "constant.numeric", "constant.language", "constant.language.boolean"),
  paint("#a44812", "entity.name.function", "support.function"),
  paint("#7a5a00", "entity.name.type", "entity.name.class", "support.type", "support.type.primitive", "support.class.component"),
  paint("#205ea6", "support.type.property-name", "support.type.property-name.json", "entity.name.tag"),
  paint("#100f0f", "variable", "variable.parameter", "variable.other.readwrite", "variable.other.property", "meta.object-literal.key"),
];

export type CodeTheme = ThemeRegistration & { name: string };

export const codeThemes = {
  light: lightPlus as CodeTheme,
  dark: darkPlus as CodeTheme,
  graphite: {
    ...darkPlus,
    name: "graphite",
    colors: { ...darkPlus.colors, "editor.background": "#181a1e", "editor.foreground": "#eceef2" },
  } as CodeTheme,
  "catppuccin-mocha": { ...catppuccinMocha, tokenColors: mochaRules() } as CodeTheme,
  "flexoki-paper": { ...lightPlus, name: "flexoki-paper", tokenColors: flexokiRules } as CodeTheme,
};

const loaders: Record<Exclude<AppTheme, keyof typeof codeThemes>, () => Promise<{ default: ThemeRegistration }>> = {
  "github-light": () => import("@shikijs/themes/github-light-default"),
  "catppuccin-latte": () => import("@shikijs/themes/catppuccin-latte"),
  "github-dimmed": () => import("@shikijs/themes/github-dark-dimmed"),
  "one-dark": () => import("@shikijs/themes/one-dark-pro"),
  "tokyo-night": () => import("@shikijs/themes/tokyo-night"),
  nord: () => import("@shikijs/themes/nord"),
  everforest: () => import("@shikijs/themes/everforest-dark"),
};

export function isBundledTheme(id: AppTheme): id is keyof typeof codeThemes {
  return Object.hasOwn(codeThemes, id);
}

export async function loadCodeTheme(id: AppTheme): Promise<CodeTheme> {
  if (isBundledTheme(id)) return codeThemes[id];
  return (await loaders[id]()).default as CodeTheme;
}
