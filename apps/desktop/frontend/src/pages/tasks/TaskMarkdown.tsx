import { Fragment, isValidElement, memo, useContext, useEffect, useState, type ReactNode } from "react";
import Markdown, { type Components, defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, CodeXml, Copy, Link2, WrapText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "../../shared/ui/button";
import { Checkbox } from "../../shared/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { msg } from "../../shared/i18n/english";
import { useLanguage } from "../../shared/i18n/language";
import { reviewMarkdown, reviewPlugins } from "./review-markdown";
import { copyText } from "../../shared/lib/clipboard";
import { normalizeLanguage, useHighlightedLines } from "../../shared/highlight/client";
import { renderHighlightTokens } from "../../shared/highlight/render";
import { useTaskLink } from "./review/review-links";
import { gitLabUpload, GitLabMedia } from "./gitlab/media";
import { useImageViewer } from "./image-viewer";
import { SuggestionBlock } from "./SuggestionBlock";
import { TaskImage } from "./TaskImage";
import "./task-markdown.css";

export function TaskIconButton({
  label,
  children,
  onClick,
  pressed,
  disabled,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-toolbar"
          variant="ghost-muted"
          aria-label={label}
          aria-pressed={pressed}
          disabled={disabled}
          onClick={onClick}
          className="aria-pressed:text-primary"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function TaskCopyButton({ text, link }: { text: string; link?: boolean }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <TaskIconButton
      label={copied ? msg("Copied") : link ? msg("Copy URL") : msg("Copy code")}
      onClick={async () => {
        try {
          await copyText(text);
          setCopied(true);
        } catch {
          toast.error(msg("Could not copy to clipboard"));
        }
      }}
    >
      {copied ? <Check className="text-status-success" /> : link ? <Link2 /> : <Copy />}
    </TaskIconButton>
  );
}

const languages: Record<string, string> = {
  javascript: "JavaScript",
  typescript: "TypeScript",
  json: "JSON",
  html: "HTML",
  css: "CSS",
  sql: "SQL",
};

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [wrap, setWrap] = useState(true);
  const lang = normalizeLanguage(language);
  const tokens = useHighlightedLines(code, lang);
  const lines = code.split("\n");
  return (
    <div className="task-issue-code overflow-hidden rounded-lg border border-border bg-muted">
      <div className="flex items-center gap-1 border-b border-border/70 px-2 py-0.5 text-xs text-muted-foreground select-none">
        <CodeXml className="mx-1 size-3.5 shrink-0" />
        <span className="flex-1 truncate font-medium">{languages[lang] || language || msg("Text")}</span>
        <TaskIconButton label={msg("Wrap long lines")} pressed={wrap} onClick={() => setWrap(!wrap)}>
          <WrapText />
        </TaskIconButton>
        <TaskCopyButton text={code} />
      </div>
      <pre
        className="scrollbar-sleek overflow-x-auto px-3.5 py-3 font-mono text-xs leading-5 [scrollbar-gutter:auto] [tab-size:2]"
        data-wrap={wrap}
      >
        <code>
          {lines.map((line, i) => (
            <Fragment key={i}>
              {renderHighlightTokens(tokens?.[i], line)}
              {i < lines.length - 1 ? "\n" : ""}
            </Fragment>
          ))}
        </code>
      </pre>
    </div>
  );
}

function shortReviewLink(href: string) {
  const { pathname } = new URL(href);
  const mr = /\/([^/]+)\/-\/merge_requests\/(\d+)\/?$/.exec(pathname);
  if (mr) return mr[1] + " !" + mr[2];
  const pr = /\/([^/]+)\/pull\/(\d+)\/?$/.exec(pathname);
  if (pr) return pr[1] + " #" + pr[2];
  return /\/browse\/([A-Z][A-Z0-9_]+-\d+)\/?$/.exec(pathname)?.[1];
}

function TaskLink({ href, children, compact }: { href?: string; children?: ReactNode; compact?: boolean }) {
  const follow = useTaskLink();
  if (!href) return <>{children}</>;
  const label = compact && children === href && shortReviewLink(href);
  const link = (
    <a
      href={href}
      onClick={(event) => {
        event.preventDefault();
        follow(href);
      }}
    >
      {label || children}
    </a>
  );
  if (!label) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent className="max-w-sm break-all">{href}</TooltipContent>
    </Tooltip>
  );
}

const components: Components = {
  pre({ children }) {
    if (!isValidElement<{ children?: string; className?: string }>(children)) return <pre>{children}</pre>;
    if (!children.props.children) return null;
    if (typeof children.props.children !== "string") return <pre>{children}</pre>;
    const language = /language-(\S+)/.exec(children.props.className ?? "")?.[1] ?? "";
    if (language.startsWith("suggestion")) return <SuggestionBlock code={children.props.children} />;
    return <CodeBlock code={children.props.children.replace(/\n$/, "")} language={language} />;
  },
  table({ children }) {
    return (
      <div className="scrollbar-sleek overflow-x-auto rounded-md border [scrollbar-gutter:auto]">
        <table>{children}</table>
      </div>
    );
  },
  input({ type, checked }) {
    return type === "checkbox" ? (
      <Checkbox
        checked={Boolean(checked)}
        disabled
        tabIndex={-1}
        className="mr-1 align-middle disabled:opacity-100"
        aria-label={checked ? msg("Completed task") : msg("Incomplete task")}
      />
    ) : null;
  },
  a({ href, children }) {
    return <TaskLink href={href}>{children}</TaskLink>;
  },
  img({ src, alt, width, height }) {
    return typeof src === "string" && src ? <TaskImage src={src} alt={alt ?? ""} width={Number(width)} height={Number(height)} /> : <>{alt}</>;
  },
};

const plugins = [remarkGfm];
const reviewComponents: Components = {
  ...components,
  a({ href, children }) {
    return (
      <TaskLink href={href} compact>
        {children}
      </TaskLink>
    );
  },
};

export const TaskMarkdown = memo(function TaskMarkdown({
  content,
  url,
  compactLinks,
  collapseDetails,
}: {
  content: string;
  url?: string;
  compactLinks?: boolean;
  collapseDetails?: boolean;
}) {
  useLanguage();
  const scope = useContext(GitLabMedia);
  const { viewer, handlers } = useImageViewer();
  return (
    <div
      className="task-issue-markdown"
      data-flow={/\/-\//.test(url ?? "") || undefined}
      {...handlers}
    >
      {viewer}
      <Markdown
        rehypePlugins={reviewPlugins}
        remarkPlugins={plugins}
        components={compactLinks ? reviewComponents : components}
        urlTransform={(value, key) => {
          const safe = defaultUrlTransform(value);
          if (!safe || !URL.canParse(safe, url)) return "";
          if (key === "src" && url && scope) {
            const upload = gitLabUpload(safe, url, scope);
            if (upload) return upload;
          }
          const link = new URL(safe, url);
          return link.protocol === "https:" || link.protocol === "http:" ? link.href : "";
        }}
      >
        {reviewMarkdown(content, collapseDetails)}
      </Markdown>
    </div>
  );
});
