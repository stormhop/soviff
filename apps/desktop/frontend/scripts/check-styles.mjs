import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import postcss from "postcss";

const dir = new URL("../src/", import.meta.url);
const errors = [];
const scrollbarFiles = new Set(["app/styles/main.css", "widgets/terminal-pane/terminal.css"]);
const files = fs.readdirSync(dir, { recursive: true });
const defined = new Set();
const sources = files.filter(name => /\.(?:css|[jt]sx?)$/.test(name)).map(name => new URL(name, dir));
for (const source of [...sources, new URL("../node_modules/tailwindcss/theme.css", import.meta.url)]) {
  for (const match of fs.readFileSync(source, "utf8").matchAll(/(?<!var\(\s*)(--[\w-]+)["'`\]]*\s*[:,)]|["'`](--[\w-]+)["'`]|@property (--[\w-]+)/g)) defined.add(match[1] ?? match[2] ?? match[3]);
}
for (const file of files.filter(name => name.endsWith(".css") && path.basename(name) !== "tokens.css")) {
  const root = postcss.parse(fs.readFileSync(new URL(file, dir), "utf8"), {from:file});
  root.walkDecls(decl => {
    for (const [, name] of decl.value.matchAll(/var\((--[\w-]+)\s*\)/g)) {
      if (!defined.has(name) && !/^--(?:radix|tw|epr)-/.test(name)) errors.push(decl.error("Undefined token " + name).message);
    }
    if (decl.prop === "scrollbar-color" || decl.prop === "scrollbar-width" && decl.value !== "none" && file !== "app/styles/main.css") {
      errors.push(decl.error("Use the shared scrollbar from app/styles/main.css").message);
    }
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
    const decls = rule.nodes.filter(node => node.type === "decl");
    const scroller = decls.find(node => /^overflow(-[xy])?$/.test(node.prop) && /auto|scroll/.test(node.value));
    const bounce = decls.filter(node => node.prop.startsWith("overscroll-behavior"));
    if (scroller && !bounce.length || bounce.some(node => /contain/.test(node.value))) {
      errors.push(rule.error("Set overscroll-behavior: none, or the macOS trackpad pulls the content past its edge").message);
    }
    let scope = "";
    for (let parent = rule.parent; parent && parent.type !== "root"; parent = parent.parent) {
      const prefix = parent.type === "atrule" ? "@" + parent.name + " " + parent.params : parent.selector;
      scope = prefix + "/" + scope;
    }
    if (/:hover/.test(rule.selector) && rule.nodes.some(node => node.type === "decl" && node.prop.startsWith("text-decoration") && node.value.includes("underline"))) {
      errors.push(rule.error("Change the color on hover instead of adding an underline").message);
    }
    for (const selector of rule.selectors) {
      if (/::-webkit-scrollbar|\.scrollbar\b(?!-)/.test(selector) && !scrollbarFiles.has(file)
        && rule.nodes.some(node => node.type === "decl" && node.value !== "0")) {
        errors.push(rule.error("Use the shared scrollbar from app/styles/main.css").message);
      }
      if (/:has\([^{]*:root/.test(selector)) errors.push(rule.error(":root inside :has() restyles the whole page on every DOM change in WebKit").message);
      if (/:has\((?:[^()]*[\s>+~,])?(?:span|div|\*)\s*[,)]/.test(selector)) errors.push(rule.error("A bare span, div or * inside :has() slows scrolling in WebKit; use a class or attribute").message);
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
  for (const match of source.matchAll(/\boverscroll(?:-[xy])?-contain\b|overscrollBehavior[XY]?: "contain"/g)) {
    const line = source.slice(0, match.index).split("\n").length;
    errors.push(file + ":" + line + ": Use overscroll-none instead of " + match[0]);
  }
  for (const match of source.matchAll(/\[scrollbar-(?:width|color):|::-webkit-scrollbar|\bscrollbar(?:Width|Color):|\b(?:vertical|horizontal)(?:ScrollbarSize|SliderSize): [1-9]|(?<!-)\bscrollbar-(?!sleek(?![\w-])|none(?![\w-])|gutter\b)[a-z][\w-]*/g)) {
    const line = source.slice(0, match.index).split("\n").length;
    errors.push(file + ":" + line + ": Use the shared scrollbar instead of " + match[0]);
  }
  for (const match of source.matchAll(/hover(?:\/[\w-]+)?:underline\b/g)) {
    const line = source.slice(0, match.index).split("\n").length;
    errors.push(file + ":" + line + ": Change the color on hover instead of adding an underline");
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
