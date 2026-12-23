import type { Element, ElementContent, Root } from "hast";

const SKIPPED = new Set(["a", "code", "pre", "svg", "math"]);

export function fadeWords({ from }: { from: number }) {
  return (tree: Root) => {
    const visit = (parent: Root | Element) => {
      parent.children.forEach((node, index) => {
        if (node.type === "element") {
          const classes = node.properties.className;
          if (!SKIPPED.has(node.tagName) && !(Array.isArray(classes) && classes.includes("katex"))) visit(node);
          return;
        }
        const start = node.position?.start.offset;
        if (node.type !== "text" || start === undefined || !node.value.trim()) return;
        parent.children[index] = {
          type: "element",
          tagName: "fade-words",
          properties: { start, settled: Math.min(node.value.length, Math.max(0, from - start)) },
          children: [node] as ElementContent[],
        };
      });
    };
    visit(tree);
  };
}

export function FadeWords({ node }: { node?: Element }) {
  const child = node?.children[0];
  const text = child?.type === "text" ? child.value : "";
  const start = Number(node?.properties.start ?? 0);
  const settled = Number(node?.properties.settled ?? 0);
  const edge = settled > 0 && settled < text.length ? text.slice(0, settled).search(/\S+$/) : settled;
  const plain = edge < 0 ? settled : edge;
  return (
    <span>
      {text.slice(0, plain)}
      {Array.from(text.slice(plain).matchAll(/\s+|\S+/g), ({ 0: part, index }) =>
        part.trim() ? <span key={start + plain + index} data-word="">{part}</span> : part,
      )}
    </span>
  );
}
