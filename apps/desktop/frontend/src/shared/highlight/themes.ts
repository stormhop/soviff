import darkPlus from "@shikijs/themes/dark-plus";
import lightPlus from "@shikijs/themes/light-plus";
import catppuccinMocha from "@shikijs/themes/catppuccin-mocha";
import { mochaPalette as palette } from "../lib/mocha-palette";

function mochaRules() {
  const paint = (foreground: string, ...scope: string[]) => ({
    scope,
    settings: { foreground, fontStyle: "" },
  });
  return [
    ...(catppuccinMocha.tokenColors ?? []),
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

export const codeThemes = {
  light: lightPlus,
  dark: darkPlus,
  "catppuccin-mocha": { ...catppuccinMocha, tokenColors: mochaRules() },
};
