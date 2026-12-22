import { describe, expect, it } from "vitest";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { prepareChatMarkdown } from "./chat-markdown";
import { splitMarkdown } from "./markdown-chunks";

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

function blocks(text: string) {
  const tree = parser.parse(text);
  visit(tree, node => { delete node.position; });
  return tree.children;
}

const filler = "A paragraph with **bold**, `code` and \\(x^2\\) that keeps going for a while.\n\n".repeat(16);
const samples = {
  prose: "# Title\n\n" + filler,
  table: "| A | B |\n|---|---|\n| `a|b` | $|x|$ |\n\n" + filler,
  fence: "```md\n# Not a heading\n\nText\n\n" + filler + "```\n\n" + filler,
  tildes: "~~~~\n~~~\n\nText\n\n```\n\n" + filler + "~~~~\n\nAfter\n\n",
  list: "1. One\n\n   ```ts\n   const a = 1;\n\n   const b = 2;\n   ```\n\n2. Two\n\nAfter\n\n" + filler,
  listFence: "- ```ts\n  const a = 1;\n  ```\n\nAfter\n\n```\n\nText\n\n" + filler + "```\n\n",
  brokenList: "- item\n\n  ```\n\nEscaped\n\n```\n\nText\n\n" + filler + "```\n\n",
  indented: "    ```\n\n```\n\nText\n\n" + filler + "```\n\n",
  dollars: "$$\nx\n\ny\n$$\n\n" + filler,
  latex: "\\[\nx \\\\[4pt]\n\n" + "y + ".repeat(300) + "z\n\nw\n\\]\n\n" + filler,
  literalBracket: "`\\[` starts\n\n```\n\\]\n\nText\n\n" + filler + "```\n\n",
  quote: "> ```\n> code\n\nAfter\n\n" + filler,
  crlf: ("Line one\r\n\r\n```\r\n\r\ncode\r\n```\r\n\r\n" + filler).replace(/\r?\n/g, "\r\n"),
};

describe("splitMarkdown", () => {
  for (const [name, sample] of Object.entries(samples)) {
    it("matches parsing the whole response: " + name, () => {
      const text = filler + sample + filler;
      const chunks = splitMarkdown(text);
      expect(chunks.join("")).toBe(text);
      const prepared = chunks.map(chunk => prepareChatMarkdown(chunk));
      expect(prepared.join("")).toBe(prepareChatMarkdown(text));
      expect(prepared.flatMap(blocks)).toEqual(blocks(prepareChatMarkdown(text)));
    });
  }

  it("keeps finished chunks unchanged while text arrives", () => {
    const text = Object.values(samples).slice(0, 5).join("");
    let previous = splitMarkdown(text.slice(0, 1));
    expect(splitMarkdown(text).length).toBeGreaterThan(4);
    for (let end = 2; end <= text.length; end += 7) {
      const next = splitMarkdown(text.slice(0, end));
      expect(next.slice(0, previous.length - 1)).toEqual(previous.slice(0, -1));
      previous = next;
    }
  });

  it("keeps responses with footnotes, references or raw blocks whole", () => {
    for (const shared of ["[^1]: note", "[link]: https://e.com", "<!-- open", "<pre>"])
      expect(splitMarkdown(filler + filler + shared + "\n\n" + filler)).toHaveLength(1);
  });
});
