import { Checkbox } from "@/components/ui/checkbox";
import { openSidebarTab } from "../../right-sidebar/tabs";
import { Fragment, isValidElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "../../../shared/api/client";
import { useThreadsStore } from "../../../entities/session/model/threads-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { Icon } from "../../../shared/ui/Icon";
import { normalizeLanguage, useHighlightedLines } from "../../../shared/highlight/client";
import { renderHighlightTokens } from "../../../shared/highlight/render";

import {routeLink} from "../../browser-pane/navigation";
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

function openChatLink(event: React.MouseEvent<HTMLAnchorElement>) {
  const {href,protocol}=event.currentTarget;
  if(protocol!=="http:" && protocol!=="https:")return;
  event.preventDefault();
  const id=event.currentTarget.closest<HTMLElement>("[data-chat-thread]")?.dataset.chatThread;
  const store=useThreadsStore.getState();
  void routeLink(store.threadsById[id||store.activeThreadId]?.workspaceId,href).catch(error=>useWorkspaceStore.getState().setToast(String(error)));
}

function openMarkdownFile(filePath: string, button: HTMLElement) {
  const threads = useThreadsStore.getState();
  const id = button.closest<HTMLElement>("[data-chat-thread]")?.dataset.chatThread;
  const activeThread = threads.threadsById[id || threads.activeThreadId];
  const ws=activeThread?.workspaceId;
  if(id && ws){
    const root=activeThread.workspacePath || activeThread.worktree || activeThread.repo;
    let path=filePath.replace(/^file:\/\//,"").replace(/^\.\//,"");
    try {path=decodeURIComponent(path)} catch {}
    const target=path.match(/(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?::\d+)?)$/);
    if(target)path=path.slice(0,target.index);
    const relative=path.startsWith(root+"/") ? path.slice(root.length+1) : path;
    if(relative && !relative.startsWith("/") && !relative.split("/").includes("..")){
      const line=target?Number(target[1]||target[2]):0;
      void openSidebarTab(ws,"editor",relative,relative.split("/").at(-1)||relative,false,false,line>0?{line}:undefined).catch(e=>useWorkspaceStore.getState().setToast(String(e)));
      return;
    }
  }
  const repo = activeThread?.worktree || activeThread?.repo || useWorkspaceStore.getState().activeRepo || "";
  const editor = useSettingsStore.getState().settings.defaultEditor || "";
  void api("system/open-file", { repo, path: filePath, text: editor }).catch((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    useWorkspaceStore.getState().setToast(msg || "Could not open file");
  });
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
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const normalized = normalizeLanguage(language);
  const highlighted = useHighlightedLines(code, normalized);
  const lines = useMemo(() => code.split("\n"), [code]);
  const label = language.trim() || "text";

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
          aria-label={copied ? "Copied" : "Copy code"}
          onClick={onCopy}
        >
          <Icon name={copied ? "check" : "copy"} size={12} />
        </button>
      </div>
      <pre data-native-chat-code-content className="scrollbar-sleek m-0 max-w-full overflow-x-auto px-3 pb-3 font-mono text-chat-code text-chat-code-foreground">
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
    return <code>{children}</code>;
  },
  table({ children }) {
    return (
      <div className="overflow-x-auto">
        <table>{children}</table>
      </div>
    );
  },
  a({ href, children }) {
    const link = classifyHref(href);
    if (link.kind === "unsafe") return <span>{children}</span>;
    if (link.kind === "external") {
      return (
        <a href={link.href} target="_blank" rel="noopener noreferrer" onClick={openChatLink}>
          {children}
        </a>
      );
    }
    if (link.kind === "anchor") {
      return (
        <a href={link.href} onClick={(e) => e.preventDefault()}>
          {children}
        </a>
      );
    }
    return (
      <button
        type="button"
        className="md-link"
        onClick={e => openMarkdownFile(link.path,e.currentTarget)}
      >
        {children}
      </button>
    );
  },
  img({src,alt}) {
    if(typeof src!=="string")return null;
    return <a href={src} target="_blank" rel="noopener noreferrer" onClick={openChatLink}><img loading="lazy" src={src} alt={alt || "Image"} className="max-h-85 max-w-full object-contain"/></a>;
  },
  input({ type, checked }) {
    if (type !== "checkbox") return null;
    return (
      <Checkbox
        className="mr-1 align-middle"
        checked={Boolean(checked)}
        disabled
        tabIndex={-1}
        aria-label={checked ? "Completed task" : "Incomplete task"}
      />
    );
  },
};

export const MarkdownContent = memo(function MarkdownContent({ text }: { text: string }) {
  return (
    <div className="native-chat-markdown space-y-3 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ul]:list-disc [&_li]:ml-5 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_a]:underline [&_th]:border-b [&_td]:border-b [&_td]:px-2 [&_th]:px-2">
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
