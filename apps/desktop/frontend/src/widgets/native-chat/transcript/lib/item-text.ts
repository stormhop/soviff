import type { Element, ElementContent, Root } from "hast";

const BLOCKS = new Set(["blockquote", "div", "ol", "p", "pre", "table", "ul"]);

export function wrapItemText() {
  return (tree: Root) => {
    const visit = (parent: Root | Element) => {
      const mixed = parent.type === "element" && parent.tagName === "li" &&
        parent.children.some((node) => node.type === "element" && BLOCKS.has(node.tagName));
      parent.children.forEach((node, index) => {
        if (node.type === "element") visit(node);
        else if (mixed && node.type === "text" && node.value.trim()) {
          parent.children[index] = {
            type: "element",
            tagName: "span",
            properties: {},
            children: [node] as ElementContent[],
          };
        }
      });
    };
    visit(tree);
  };
}
