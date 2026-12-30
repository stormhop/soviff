import { isWindowsAbsolute } from "../../../shared/lib/local-path";
import type { MemorySource } from "../../../entities/session/model/types";
import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { ImageLink, MarkdownImage, VideoLink } from "../images/ChatGallery";
import { ChatVisualization } from "./ChatVisualization";
import { ChatLink } from "./ChatLink";
import { Checkbox } from "@/components/ui/checkbox";
import { createContext, Fragment, isValidElement, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { providerMarkdown, visualizationPath } from "./lib/provider-markdown";
import { chatMarkdown, messageText, prepareChatMarkdown, type MarkdownPart } from "./lib/chat-markdown";
import { splitMarkdown } from "./lib/markdown-chunks";
import { wrapItemParagraphs, wrapItemText } from "./lib/item-text";
import { fadeWords, FadeWords } from "./lib/word-fade";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { Check, Copy, WrapText } from "lucide-react";
import { Hint } from "../../../shared/ui/Hint";
import { normalizeLanguage, useHighlightedLines } from "../../../shared/highlight/client";
import { renderHighlightTokens } from "../../../shared/highlight/render";

const REMARK_PLUGINS = [remarkGfm, remarkMath, chatMarkdown];
const REHYPE_PLUGINS = [rehypeKatex, wrapItemText];
const LIVE_REHYPE_PLUGINS = [rehypeKatex, wrapItemParagraphs];
type MarkdownSource = { id: string; offset: number };
const MarkdownSources = createContext<MarkdownSource[]>([]);

function useSource(offset: number) {
  const sources = useContext(MarkdownSources);
  return sources.find(source => source.offset <= offset) ?? { id: "", offset: 0 };
}

function extractText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return extractText(node.props.children);
  return "";
}

type LinkKind =
  | { kind: "external"; href: string }
  | { kind: "file"; path: string }
  | { kind: "anchor"; href: string }
  | { kind: "unsafe" };

const lineLink = /^[\w.-]+\.[\w-]+:\d+(?::\d+)?$/;

function classifyHref(href?: string): LinkKind {
  if (!href) return { kind: "unsafe" };
  const trimmed = href.trim();
  if (!trimmed) return { kind: "unsafe" };
  if (trimmed.startsWith("#")) return { kind: "anchor", href: trimmed };
  if (
    lineLink.test(trimmed) ||
    isWindowsAbsolute(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("../") ||
    /^file:\/\//i.test(trimmed)
  ) {
    return { kind: "file", path: trimmed };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:") {
        return { kind: "external", href: trimmed };
      }
      return { kind: "unsafe" };
    } catch {
      return { kind: "file", path: trimmed };
    }
  }
  return { kind: "file", path: trimmed };
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  if (typeof document === "undefined") return false;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

const CodeBlock = memo(function CodeBlock({
  code,
  language,
}: {
  code: string;
  language: string;
}) {
  useLanguage();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const normalized = normalizeLanguage(language);
  const highlighted = useHighlightedLines(code, normalized);
  const lines = useMemo(() => code.split("\n"), [code]);
  const [wrapped, setWrapped] = useState(false);
  const wrapLabel = wrapped ? msg("Unwrap code") : msg("Wrap code");
  const copyLabel = copied ? msg("Copied") : msg("Copy code");

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  function onCopy() {
    void copyToClipboard(code).then((ok) => {
      if (!ok) return;
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1800);
    });
  }

  const actions = code && (
    <div data-chat-find-skip="" className="flex shrink-0 items-center gap-0.5">
      <Hint label={wrapLabel}>
        <button type="button" className="native-chat-code-action" aria-label={wrapLabel} aria-pressed={wrapped} onClick={() => setWrapped(!wrapped)}>
          <WrapText className="size-3.5" />
        </button>
      </Hint>
      <Hint label={copyLabel}>
        <button type="button" className="native-chat-code-action" aria-label={copyLabel} onClick={onCopy}>
          {copied ? <Check className="size-3.5 text-status-success" /> : <Copy className="size-3.5" />}
        </button>
      </Hint>
    </div>
  );
  return (
    <div dir="ltr" data-native-chat-code-block className="group/code relative my-3 min-w-0 max-w-full overflow-hidden rounded-lg border border-chat-code-border bg-chat-code-surface" data-lang={normalized}>
      {language && (
        <div data-chat-find-skip="" className="flex h-7.5 items-center justify-between px-3">
          <span className="truncate font-sans text-xs text-chat-foreground-faint">{language}</span>
          {actions}
        </div>
      )}
      <pre
        data-native-chat-code-content
        className={`scrollbar-sleek m-0 max-w-full overflow-y-hidden [scrollbar-gutter:auto] font-mono text-chat-code text-chat-code-foreground ${
          wrapped ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "overflow-x-auto"
        } ${language ? "px-3.5 pt-0.5 pb-3" : "mr-17 p-3 pr-1.5"}`}
      >
        <code>
          {lines.map((line, i) => (
            <Fragment key={i}>
              {renderHighlightTokens(highlighted?.[i], line)}
              {i < lines.length - 1 ? "\n" : ""}
            </Fragment>
          ))}
        </code>
      </pre>
      {!language && (
        <div className="native-chat-code-floating absolute right-1.5 top-1.5">{actions}</div>
      )}
    </div>
  );
});

const MARKDOWN_COMPONENTS = {
  "fade-words": FadeWords,
  pre({ children }) {
    if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
      const className = children.props.className || "";
      const langMatch = className.match(/language-([^\s]+)/);
      const raw = extractText(children.props.children).replace(/\n$/, "");
      return <CodeBlock code={raw} language={langMatch ? langMatch[1] : ""} />;
    }
    const raw = extractText(children).replace(/\n$/, "");
    return <CodeBlock code={raw} language="" />;
  },
  code({ children }) {
    const short = typeof children === "string" && children.length <= 12;
    return <code className={short ? "whitespace-nowrap" : undefined}>{children}</code>;
  },
  table({ children }) {
    return (
      <div className="native-chat-table-scroll scrollbar-sleek overflow-x-auto overflow-y-hidden">
        <table>{children}</table>
      </div>
    );
  },
  a: function MarkdownLink({ href, children, node, id, "aria-label": label }) {
    const source = useSource(node?.position?.start.offset ?? 0);
    const link = classifyHref(href);
    if (link.kind === "unsafe") return <span>{children}</span>;
    if (node?.children.length === 1 && node.children[0].type === "element" && node.children[0].tagName === "img") {
      return <ImageLink.Provider value={{ href: href!, file: link.kind === "file" }}>{children}</ImageLink.Provider>;
    }
    if (link.kind === "external") {
      if (link.href.startsWith("mailto:")) return <a href={link.href}>{children}</a>;
      return <ChatLink href={link.href}>{children}</ChatLink>;
    }
    if (link.kind === "anchor") {
      return (
        <a id={id} href={link.href} aria-label={label} onClick={event => {
          event.preventDefault();
          let fragment = link.href.slice(1);
          try { fragment = decodeURIComponent(fragment); } catch {}
          const container = event.currentTarget.closest(".native-chat-markdown");
          const headings = container?.querySelectorAll("h1,h2,h3,h4,h5,h6");
          const target = Array.from(container?.querySelectorAll("[id]") ?? []).find(el => el.id === fragment)
            ?? Array.from(headings || []).find(heading =>
              heading.textContent?.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s+/g, "-") === fragment
            );
          if (target) target.scrollIntoView({ block: "nearest" });
          else useWorkspaceStore.getState().setToast(msg("Heading not found"));
        }}>
          {children}
        </a>
      );
    }
    return (
      <VideoLink itemId={source.id} index={(node?.position?.start.offset ?? 0) - source.offset} href={link.path}>{children}</VideoLink>
    );
  },
  img: function ChatMarkdownImage({ src, alt, node }) {
    const offset = node?.position?.start.offset ?? 0;
    const source = useSource(offset);
    const visualization = typeof src === "string" ? visualizationPath(src) : undefined;
    if (visualization) return <ChatVisualization itemId={source.id} path={visualization} title={alt} />;
    return typeof src === "string" ? (
      <MarkdownImage itemId={source.id} src={src} alt={alt} index={offset - source.offset} />
    ) : null;
  },
  input({ type, checked }) {
    if (type !== "checkbox") return null;
    return (
      <Checkbox
        className="inline-grid"
        checked={Boolean(checked)}
        disabled
        tabIndex={-1}
        aria-label={checked ? msg("Completed task") : msg("Incomplete task")}
      />
    );
  },
} as Components;

function markdownUrl(url: string, key: string) {
  if (key === "src" && visualizationPath(url)) return url;
  return (key === "href" || key === "src") && (/^file:\/\/\//i.test(url) || lineLink.test(url) || isWindowsAbsolute(url))
    ? url
    : defaultUrlTransform(url);
}

const MarkdownChunk = memo(function MarkdownChunk({ text, sources, live, fadeFrom }: { text: string; sources: MarkdownSource[]; live: boolean; fadeFrom?: number }) {
  const rehypePlugins = fadeFrom === undefined
    ? live ? LIVE_REHYPE_PLUGINS : REHYPE_PLUGINS
    : [rehypeKatex, [fadeWords, { from: fadeFrom }] as [typeof fadeWords, { from: number }], wrapItemParagraphs];
  return (
    <MarkdownSources.Provider value={sources}>
      <ReactMarkdown urlTransform={markdownUrl} remarkPlugins={REMARK_PLUGINS} rehypePlugins={rehypePlugins} components={MARKDOWN_COMPONENTS}>
        {text}
      </ReactMarkdown>
    </MarkdownSources.Provider>
  );
}, (prev, next) =>
  prev.text === next.text &&
  prev.live === next.live &&
  prev.fadeFrom === next.fadeFrom &&
  prev.sources.length === next.sources.length &&
  prev.sources.every((source, i) => source.id === next.sources[i].id && source.offset === next.sources[i].offset),
);

function useSettledLength(text: string, fading: number) {
  const previous = useRef({ text: "", length: 0 });
  const length = Math.max(0, text.length - fading);
  const continued = text.startsWith(previous.current.text) || previous.current.text.startsWith(text);
  previous.current = { text, length: continued ? Math.max(previous.current.length, length) : length };
  return previous.current.length;
}

function usePreparedChunks(text: string, streaming = false) {
  const cache = useRef<Array<{ raw: string; live: boolean; text: string }>>([]);
  const raw = splitMarkdown(text);
  cache.current = raw.map((part, i) => {
    const live = streaming && i === raw.length - 1;
    const previous = cache.current[i];
    if (previous?.raw === part && previous.live === live) return previous;
    return { raw: part, live, text: prepareChatMarkdown(part, live) };
  });
  return cache.current;
}

export const MarkdownContent = memo(function MarkdownContent({ text, itemId, prefix, streaming, fading = 0, memorySources }: {
  text: string;
  itemId?: string;
  prefix?: MarkdownPart[];
  streaming?: boolean;
  fading?: number;
  memorySources?: MemorySource[];
}) {
  const reply = providerMarkdown(messageText(prefix, text), streaming);
  const notes = memorySources?.length ? memorySources : reply.sources;
  const chunks = usePreparedChunks(reply.text, streaming);
  const markdown = prefix?.length ? chunks.map(chunk => chunk.text).join("") : "";
  const sources: MarkdownSource[] = [];
  let offset = 0;
  for (const part of prefix ?? []) {
    sources.push({ id: part.id, offset });
    const lines = part.text.split("\n").length;
    for (let i = 0; i < lines; i++) offset = markdown.indexOf("\n", offset) + 1;
  }
  sources.push({ id: itemId ?? "", offset });
  sources.reverse();
  const settled = useSettledLength(reply.text, fading);
  const live = streaming || fading > 0;
  let base = 0;
  let rawBase = 0;
  return (
    <div data-chat-link-item={itemId} data-live={live || undefined} className="native-chat-markdown space-y-3 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ul]:list-disc [&_li]:ml-5 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_a]:underline">
      {chunks.map((chunk, i) => {
        const shifted = sources.map(source => ({ id: source.id, offset: source.offset - base }));
        const fadeFrom = fading > 0 && rawBase + chunk.raw.length > settled || streaming && i === chunks.length - 1
          ? Math.max(0, settled - rawBase)
          : undefined;
        base += chunk.text.length;
        rawBase += chunk.raw.length;
        return <MarkdownChunk key={i} text={chunk.text} sources={shifted} live={live} fadeFrom={fadeFrom} />;
      })}
      {notes.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{msg("Memory sources")}</summary>
          <ul>
            {notes.map(({ location, note }, i) => <li key={i}><code>{location}</code> {note}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
});
