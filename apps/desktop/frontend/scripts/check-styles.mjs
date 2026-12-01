import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";

const dir = new URL("../src/", import.meta.url);
const errors = [];
for (const file of fs.readdirSync(dir, {recursive:true}).filter(name => name.endsWith(".css") && path.basename(name) !== "tokens.css")) {
  const root = postcss.parse(fs.readFileSync(new URL(file, dir), "utf8"), {from:file});
  root.walkDecls("font-size", decl => {
    if (/\b[\d.]+px\b/.test(decl.value)) errors.push(decl.error("Use a font-size token").message);
  });
  const seen = new Set();
  root.walkRules(rule => {
    let scope = "";
    for (let parent = rule.parent; parent?.type === "atrule"; parent = parent.parent) scope = parent.name + " " + parent.params + "/" + scope;
    for (const selector of rule.selectors) {
      const key = scope + selector.trim();
      if (seen.has(key)) errors.push(rule.error("Repeated selector " + selector).message);
      seen.add(key);
    }
  });
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
