import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import postcss from "postcss";

const dir = new URL("../src/", import.meta.url);
const errors = [];
const files = fs.readdirSync(dir, { recursive: true });
for (const file of files.filter(name => name.endsWith(".css") && path.basename(name) !== "tokens.css")) {
  const root = postcss.parse(fs.readFileSync(new URL(file, dir), "utf8"), {from:file});
  root.walkDecls(decl => {
    if ((decl.prop === "font-size" || decl.prop === "font") && /(?:^|\s)[\d.]+(?:px|rem)\b/.test(decl.value)) {
      errors.push(decl.error("Use a font-size token").message);
    }
    if (decl.parent.name !== "font-face" && (decl.prop === "font-weight" && /^\d+$/.test(decl.value) || decl.prop === "font" && /^\d{3}\s/.test(decl.value)) && !/^[456]00\b/.test(decl.value)) {
      errors.push(decl.error("Use font weight 400, 500 or 600").message);
    }
    if (decl.prop === "border-radius" && /(?:^|\s)(?:[4-9]|1[0-2])px\b|\d(?:rem)\b/.test(decl.value)) {
      errors.push(decl.error("Use a radius token").message);
    }
    if (/#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b|\b(?:rgba?|hsla?)\(|^(?:black|white)$/i.test(decl.value)) {
      errors.push(decl.error("Use a theme color or shadow token").message);
    }
  });
  const seen = new Set();
  root.walkRules(rule => {
    let scope = "";
    for (let parent = rule.parent; parent && parent.type !== "root"; parent = parent.parent) {
      const prefix = parent.type === "atrule" ? "@" + parent.name + " " + parent.params : parent.selector;
      scope = prefix + "/" + scope;
    }
    for (const selector of rule.selectors) {
      if (/:has\([^{]*:root/.test(selector)) errors.push(rule.error(":root inside :has() restyles the whole page on every DOM change in WebKit").message);
      const key = scope + selector.trim();
      if (seen.has(key)) errors.push(rule.error("Repeated selector " + selector).message);
      seen.add(key);
    }
  });
}
for (const file of files.filter(name => /\.[jt]sx?$/.test(name))) {
  const source = fs.readFileSync(new URL(file, dir), "utf8");
  const literalStyle = /\bfont-(?:bold|extrabold|black|light|thin|\[\d+\])(?![\w-])|\brounded-\[[\d.]+(?:px|rem)\]|\btext-\[[\d.]+(?:px|rem)\]|\b(?:bg|text|border|ring|outline|fill|stroke|shadow|from|via|to)-(?:black|white|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3})\b|\b(?:bg|text|border|shadow)-\[[^\]\s]*(?:#|rgba?\()/g;
  for (const match of source.matchAll(literalStyle)) {
    const line = source.slice(0, match.index).split("\n").length;
    errors.push(file + ":" + line + ": Use a theme token instead of " + match[0]);
  }
  for (const match of source.matchAll(/\bhas-focus-visible\b/g)) {
    const line = source.slice(0, match.index).split("\n").length;
    errors.push(file + ":" + line + ": has-focus-visible puts :root inside :has(), which restyles the whole page on every DOM change in WebKit; use has-[:focus-visible]");
  }
}
for (const file of files.filter(name => /\.[jt]sx?$/.test(name) && !name.startsWith("shared/ui/"))) {
  const source = fs.readFileSync(new URL(file, dir), "utf8");
  if (!/<(?:select|input)\b/.test(source)) continue;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true,
    /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : undefined);
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(tree);
      const checkbox = tag === "input" && node.attributes.properties.some(attr => {
        if (!ts.isJsxAttribute(attr) || attr.name.getText(tree) !== "type") return false;
        const value = attr.initializer;
        const literal = value && ts.isJsxExpression(value) ? value.expression : value;
        return literal && ts.isStringLiteralLike(literal) && literal.text === "checkbox";
      });
      if (tag === "select" || checkbox) {
        const { line } = tree.getLineAndCharacterOfPosition(node.getStart(tree));
        errors.push(file + ":" + (line + 1) + ": Use a control from shared/ui");
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
