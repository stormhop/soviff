import base from "./visualization-frame.css?raw";

const copied = [
  "background", "foreground", "card", "popover", "popover-foreground", "primary", "primary-foreground", "secondary",
  "secondary-foreground", "muted", "muted-foreground", "accent", "accent-foreground", "destructive", "border", "input",
  "ring", "font-sans", "font-mono", "hue-orange",
];
const palette = {
  "card-foreground": "--foreground",
  blue: "--hue-blue",
  orange: "--hue-orange",
  green: "--hue-green",
  red: "--hue-red",
  purple: "--hue-purple",
  yellow: "--hue-amber",
  "viz-series-1": "--hue-blue",
  "viz-series-2": "--hue-orange",
  "viz-series-3": "--hue-green",
  "viz-series-4": "--hue-red",
  "viz-series-5": "--hue-purple",
  "viz-series-6": "--muted-foreground",
};

export function visualizationTheme() {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const colors = [
    ...copied.map(name => [name, read("--" + name)]),
    ...Object.entries(palette).map(([name, source]) => [name, read(source)]),
  ].filter(([, value]) => value).map(([name, value]) => `--${name}:${value};`).join("");
  const scheme = root.classList.contains("dark") ? "dark" : "light";
  return `:root{color-scheme:${scheme};--font-size-base:13px;--radius:8px;--radius-sm:4px;--radius-md:6px;--radius-lg:8px;--radius-2xl:16px;--shadow-sm:none;${colors}}`;
}

export function watchTheme(change: () => void) {
  const observer = new MutationObserver(change);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  return () => observer.disconnect();
}

const hosts = "https://cdnjs.cloudflare.com https://esm.sh https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com https://fonts.gstatic.com https://fonts.bunny.net";
const widgets = "https://persistent.oaistatic.com/plugins/visualize/";
const policy = [
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' ${hosts} ${widgets}`,
  `style-src 'unsafe-inline' ${hosts} ${widgets}`,
  `img-src data: blob: ${hosts}`,
  `font-src data: ${hosts}`,
  "worker-src blob:",
  "connect-src data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const bridge = `(() => {
  const send = parent.postMessage.bind(parent);
  let state = null;
  window.openai = {
    get widgetState() { return state; },
    setWidgetState: async next => { state = next; },
    sendFollowUpMessage: async () => { throw new Error("Not supported"); },
  };
  const measure = () => document.body ? Math.ceil(document.body.getBoundingClientRect().height) : 0;
  const report = () => send({ visualization: "size", height: measure() }, "*");
  addEventListener("error", () => { if (measure() < 8) send({ visualization: "failed" }, "*"); }, true);
  addEventListener("DOMContentLoaded", () => new ResizeObserver(report).observe(document.body));
  addEventListener("load", report);
})();`;

export function visualizationDocument(fragment: string, theme: string) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${theme}${base}</style><script>${bridge}</script></head><body>${fragment}</body></html>`;
}

export type VisualizationMessage = { height: number } | "failed";

export function visualizationMessage(data: unknown): VisualizationMessage | undefined {
  if (!data || typeof data !== "object") return;
  const { visualization, height } = data as { visualization?: unknown; height?: unknown };
  if (visualization === "failed") return "failed";
  if (visualization === "size" && typeof height === "number" && height >= 8) return { height: Math.min(4000, height) };
}
