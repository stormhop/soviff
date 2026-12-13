import { useLanguage } from "../../../shared/i18n/language";
import { msg } from "../../../shared/i18n/use-translate";
import { ChatLink } from "./ChatLink";
import { Checkbox } from "@/components/ui/checkbox";
import { Fragment, isValidElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { Icon } from "../../../shared/ui/Icon";
import { normalizeLanguage, useHighlightedLines } from "../../../shared/highlight/client";
import { renderHighlightTokens } from "../../../shared/highlight/render";

const REMARK_PLUGINS = [remarkGfm];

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

function classifyHref(href?: string): LinkKind {
  if (!href) return { kind: "unsafe" };
  const trimmed = href.trim();
  if (!trimmed) return { kind: "unsafe" };
  if (trimmed.startsWith("#")) return { kind: "anchor", href: trimmed };
  if (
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
  const label = language.trim() || msg("text");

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

  return (
    <div data-native-chat-code-block className="group/code relative my-3 min-w-0 max-w-full overflow-hidden rounded-lg border border-chat-code-border bg-chat-code-surface" data-lang={normalized}>
      <div className="flex h-7.5 items-center justify-between px-3">
        <span className="truncate font-sans text-xs text-chat-foreground-faint">{label}</span>
        <button
          type="button"
          className="flex size-6 items-center justify-center rounded-md text-chat-foreground-faint hover:bg-accent"
          aria-label={copied ? msg("Copied") : msg("Copy code")}
          onClick={onCopy}
        >
          <Icon name={copied ? "check" : "copy"} size={12} />
        </button>
      </div>
      <pre data-native-chat-code-content className="scrollbar-sleek m-0 max-w-full overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto] px-3 pb-3 font-mono text-chat-code text-chat-code-foreground">
        <code>
          {lines.map((line, i) => (
            <Fragment key={i}>
              {renderHighlightTokens(highlighted?.[i], line)}
              {i < lines.length - 1 ? "\n" : ""}
            </Fragment>
          ))}
        </code>
      </pre>
    </div>
  );
});

const MARKDOWN_COMPONENTS: Components = {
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
  a({ href, children }) {
    const link = classifyHref(href);
    if (link.kind === "unsafe") return <span>{children}</span>;
    if (link.kind === "external") {
      if (link.href.startsWith("mailto:")) return <a href={link.href}>{children}</a>;
      return <ChatLink href={link.href}>{children}</ChatLink>;
    }
    if (link.kind === "anchor") {
      return (
        <a href={link.href} onClick={event => {
          event.preventDefault();
          let fragment = link.href.slice(1);
          try { fragment = decodeURIComponent(fragment); } catch {}
          const headings = event.currentTarget.closest(".native-chat-markdown")?.querySelectorAll("h1,h2,h3,h4,h5,h6");
          const target = Array.from(headings || []).find(heading =>
            heading.textContent?.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s+/g, "-") === fragment
          );
          if (target) target.scrollIntoView({ block: "nearest" });
          else useWorkspaceStore.getState().setToast(msg("Heading not found"));
        }}>
          {children}
        </a>
      );
    }
    return <ChatLink href={link.path} file>{children}</ChatLink>;
  },
  img({src,alt}) {
    if(typeof src!=="string")return null;
    const img = <img loading="lazy" src={src} alt={alt || "Image"} className="max-h-85 max-w-full object-contain"/>;
    const link = classifyHref(src);
    if (link.kind === "file") return <ChatLink href={src} file>{img}</ChatLink>;
    if (link.kind === "external") return <ChatLink href={src}>{img}</ChatLink>;
    return img;
  },
  input({ type, checked }) {
    if (type !== "checkbox") return null;
    return (
      <Checkbox
        className="mr-1 align-middle"
        checked={Boolean(checked)}
        disabled
        tabIndex={-1}
        aria-label={checked ? msg("Completed task") : msg("Incomplete task")}
      />
    );
  },
};

export const MarkdownContent = memo(function MarkdownContent({ text, itemId }: { text: string; itemId?: string }) {
  return (
    <div data-chat-link-item={itemId} className="native-chat-markdown space-y-3 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ul]:list-disc [&_li]:ml-5 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_a]:underline [&_th]:border-b [&_td]:border-b [&_td]:px-2 [&_th]:px-2">
      <ReactMarkdown urlTransform={(url, key) => (key === "href" || key === "src") && /^file:\/\/\//i.test(url) ? url : defaultUrlTransform(url)} remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
