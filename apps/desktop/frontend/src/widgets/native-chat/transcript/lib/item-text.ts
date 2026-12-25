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

export function wrapItemParagraphs() {
  return (tree: Root) => {
    const visit = (parent: Root | Element) => {
      if (parent.type === "element" && parent.tagName === "li") {
        const children: ElementContent[] = [];
        let paragraph: Element | undefined;
        for (const node of parent.children) {
          if (node.type === "element" && BLOCKS.has(node.tagName)) {
            paragraph = undefined;
            children.push(node);
          } else if (paragraph) {
            paragraph.children.push(node);
          } else if (node.type === "text" && !node.value.trim()) {
            children.push(node);
          } else {
            paragraph = { type: "element", tagName: "p", properties: {}, children: [node] };
            children.push(paragraph);
          }
        }
        parent.children = children;
      }
      for (const node of parent.children) if (node.type === "element") visit(node);
    };
    visit(tree);
  };
}
