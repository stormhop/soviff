import postcss from "postcss";

function calls(selector: string, names: RegExp) {
  const found: string[] = [];
  for (const match of selector.matchAll(names)) {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    while (end < selector.length && depth) {
      if (selector[end] === "\\") end++;
      else if (selector[end] === "(") depth++;
      else if (selector[end] === ")") depth--;
      end++;
    }
    found.push(selector.slice(start, end - 1));
  }
  return found;
}

function hasCombinator(selector: string) {
  let plain = selector.replace(/\\./g, "x").replace(/\[[^\]]*\]/g, "x");
  for (let previous = ""; previous !== plain;) {
    previous = plain;
    plain = plain.replace(/\([^()]*\)/g, "");
  }
  return plain.split(",").some((part) => /[\s>+~]/.test(part.trim()));
}

function matchesAnyElement(selector: string) {
  return /(?:^|[\s>+~,(])(?:span|div|\*)\s*(?=$|[,)])/.test(selector.replace(/\[[^\]]*\]/g, "[]"));
}

export function slowHasSelectors(css: string) {
  const slow: string[] = [];
  postcss.parse(css).walkRules((rule) => {
    const args = calls(rule.selector, /:has\(/g);
    const nested = args.flatMap((arg) => calls(arg, /:(?:is|where|not)\(/g));
    if (nested.some(hasCombinator) || args.some(matchesAnyElement)) slow.push(rule.selector);
  });
  return slow;
}
