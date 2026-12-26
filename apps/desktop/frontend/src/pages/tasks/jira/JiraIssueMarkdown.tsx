import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { useImageViewer } from "../image-viewer";
import { TaskImage } from "../TaskImage";
import { jiraAttachmentSource } from "./api";
import type { JiraAttachment } from "./types";
import { browse } from "../data";

const REMARK_PLUGINS = [remarkGfm];

function openLink(event: React.MouseEvent<HTMLAnchorElement>, href?: string) {
  event.preventDefault();
  if (href && /^https?:\/\//i.test(href)) void browse(href);
}

const DOCUMENT_COMPONENTS: Components = {
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  a: ({ href, children }) => (
    <a
      href={href || undefined}
      className="break-all text-primary underline underline-offset-2 hover:text-primary/80"
      onClick={(event) => openLink(event, href)}
    >
      {children}
    </a>
  ),
  code: ({ children, className }) => (
    <code className={cn("rounded bg-accent px-1 py-px font-mono text-[0.9em]", className)}>{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="my-2 max-w-full overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto] rounded-md bg-accent p-3 font-mono text-xs [&_code]:bg-transparent [&_code]:p-0">
      {children}
    </pre>
  ),
  ul: ({ children }) => <ul className="my-2 ms-5 list-disc space-y-1">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="my-2 ms-5 list-decimal space-y-1">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="leading-relaxed [&>input]:pointer-events-none">{children}</li>,
  h1: ({ children }) => <h1 className="mt-4 mb-2 text-lg font-semibold first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-4 mb-2 text-base font-semibold first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-3 mb-1.5 text-sm font-semibold first:mt-0">{children}</h3>,
  h4: ({ children }) => <h4 className="mt-3 mb-1.5 font-semibold first:mt-0">{children}</h4>,
  hr: () => <hr className="my-4 border-border/60" />,
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-s-2 border-border/70 ps-3 text-muted-foreground">{children}</blockquote>
  ),
  img: ({ src, alt }) => <TaskImage src={typeof src === "string" ? src : undefined} alt={alt ?? ""} />,
  table: ({ children }) => (
    <div className="my-3 max-w-full overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto] rounded-md border border-border/60">
      <table className="min-w-full border-collapse text-ui [&_td]:border [&_td]:border-border/50 [&_td]:px-2 [&_td]:py-1.5 [&_th]:border [&_th]:border-border/50 [&_th]:bg-muted/60 [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-start [&_th]:font-semibold">
        {children}
      </table>
    </div>
  ),
};

export function JiraIssueMarkdown({
  content,
  className,
  issueKey,
  siteId,
  attachments = [],
}: {
  content: string;
  className?: string;
  issueKey?: string;
  siteId?: string;
  attachments?: readonly JiraAttachment[];
}) {
  const urlTransform = (value: string, key: string) => {
    if (key === "src" && value.startsWith("jira-attachment:") && issueKey && siteId) {
      return jiraAttachmentSource(value.slice("jira-attachment:".length), siteId, issueKey, attachments) ?? "";
    }
    return defaultUrlTransform(value);
  };
  const { viewer, handlers } = useImageViewer();
  return (
    <div {...handlers} className={cn("min-w-0 max-w-full text-foreground [overflow-wrap:anywhere]", className)}>
      {viewer}
      <Markdown remarkPlugins={REMARK_PLUGINS} components={DOCUMENT_COMPONENTS} urlTransform={urlTransform}>
        {content}
      </Markdown>
    </div>
  );
}
