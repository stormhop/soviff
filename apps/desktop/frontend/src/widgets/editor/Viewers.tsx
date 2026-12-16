import { isAbsoluteFilePath } from "../../shared/lib/local-path";
import { msg } from "../../shared/i18n/use-translate";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  lazy,
  Suspense,
  type ReactNode,
} from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import katex from "rehype-katex";
import "katex/dist/katex.min.css";
import Papa from "papaparse";
import { Lexer } from "marked";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { FileDocument } from "./document";
import {
  isCsvExt,
  isImageExt,
  isImageMime,
  isMarkdownExt,
  isMediaExt,
  isMediaMime,
  isMermaidExt,
  isNotebookExt,
  isPdfExt,
  isPdfMime,
  isSvgExt,
  mimeTypeForFile,
  rawFileUrl,
} from "./file-types";
import { ImageViewer } from "./ImageViewer";
import { MediaViewer } from "./MediaViewer";
import { IpynbViewer } from "./IpynbViewer";
import { OpenDefaultAppButton } from "./OpenDefaultAppButton";
const Pdf = lazy(() => import("./Pdf"));
function Rows({
  count,
  render,
  markdown = false,
  estimate,
}: {
  count: number;
  render: (i: number) => ReactNode;
  estimate: number;
  markdown?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    useAnimationFrameWithResizeObserver: true,
    count,
    getScrollElement: () => host.current,
    estimateSize: () => estimate,
    overscan: 5,
  });
  return (
    <div className={markdown ? "editor-reader markdown-preview" : "editor-reader"} ref={host}>
      <div style={{ height: list.getTotalSize(), position: "relative" }}>
        {list.getVirtualItems().map((v) => (
          <div
            key={v.key}
            ref={list.measureElement}
            data-index={v.index}
            style={{
              position: "absolute",
              top: 0,
              width: "100%",
              transform: "translateY(" + v.start + "px)",
            }}
          >
            {render(v.index)}
          </div>
        ))}
      </div>
    </div>
  );
}
let diagramId = 0;
function Diagram({ source }: { source: string }) {
  const [url, set] = useState(""),
    [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    void import("mermaid")
      .then(async ({ default: m }) => {
        m.initialize({ startOnLoad: false, securityLevel: "strict" });
        const { svg } = await m.render("diagram" + ++diagramId, source);
        if (live) set("data:image/svg+xml," + encodeURIComponent(svg));
      })
      .catch((e) => {
        if (live) fail(String(e));
      });
    return () => {
      live = false;
    };
  }, [source]);
  return error ? (
    <pre>{error}</pre>
  ) : url ? (
    <img alt={msg("Mermaid diagram")} src={url} />
  ) : null;
}
function MarkdownPreview({ text }: { text: string }) {
  const blocks = useMemo(
    () => Lexer.lex(text).filter((v) => v.type !== "space"),
    [text],
  );
  return (
    <Rows
      markdown
      count={blocks.length}
      estimate={54}
      render={(i) => (
        <Markdown
          remarkPlugins={[gfm, math]}
          rehypePlugins={[katex]}
          components={{
            code: ({ children, className }) =>
              className === "language-mermaid" ? (
                <Diagram source={String(children)} />
              ) : (
                <code className={className}>{children}</code>
              ),
          }}
        >
          {blocks[i].raw}
        </Markdown>
      )}
    />
  );
}
function Csv({ text, ext }: { text: string; ext: string }) {
  const rows = useMemo(
    () =>
      Papa.parse<string[]>(text, {
        delimiter: ext === "csv" ? "," : "\t",
        skipEmptyLines: true,
      }).data,
    [text, ext],
  );
  const [search, find] = useState(""),
    [sort, order] = useState({ column: -1, direction: 1 });
  const visible = useMemo(() => {
    const values = rows
      .slice(1)
      .filter(
        (row) =>
          !search ||
          row.some((cell) => cell.toLowerCase().includes(search.toLowerCase())),
      );
    if (sort.column >= 0)
      values.sort(
        (a, b) =>
          (a[sort.column] || "").localeCompare(
            b[sort.column] || "",
            undefined,
            { numeric: true },
          ) * sort.direction,
      );
    return values;
  }, [rows, search, sort]);
  const cells = (row: string[], header = false) =>
    row.map((cell, j) =>
      header ? (
        <button
          role="columnheader"
          onClick={() =>
            order({
              column: j,
              direction: j === sort.column ? -sort.direction : 1,
            })
          }
          key={j}
        >
          {cell}
        </button>
      ) : (
        <span role="cell" key={j}>
          {cell}
        </span>
      ),
    );
  return (
    <>
      <div className="editor-toolbar">
        <input
          aria-label={msg("Search rows")}
          placeholder={msg("Search rows…")}
          value={search}
          onChange={(e) => find(e.target.value)}
        />
        <span>{visible.length}{msg(" rows")}</span>
      </div>
      <Rows
        count={visible.length + 1}
        estimate={28}
        render={(i) => (
          <div role="row" className="csv-row">
            {i === 0 ? cells(rows[0] || [], true) : cells(visible[i - 1])}
          </div>
        )}
      />
    </>
  );
}
export default function Viewers({
  doc,
  ext,
}: {
  doc: FileDocument;
  ext: string;
}) {
  const file = doc.disk!,
    text = doc.model.getValue();
  const isLinked = isAbsoluteFilePath(doc.path);
  const mime = mimeTypeForFile(doc.path, file.mimeType || file.imageType);
  const rawUrl = !isLinked ? rawFileUrl(doc.workspaceId, doc.path, file.mtime) : undefined;

  if (isCsvExt(ext)) return <Csv text={text} ext={ext} />;
  if (isMarkdownExt(ext)) return <MarkdownPreview text={text} />;
  if (isMermaidExt(ext))
    return (
      <div className="editor-reader">
        <Diagram source={text} />
      </div>
    );
  if (isNotebookExt(ext)) return <IpynbViewer text={text} />;
  if (isPdfExt(ext) || isPdfMime(mime))
    return (
      <Suspense fallback={<div aria-label={msg("PDF")} aria-busy="true" />}>
        <Pdf
          src={rawUrl}
          data={rawUrl ? undefined : file.content}
          binary={file.binary}
          filePath={doc.path}
          preferenceKey={`${doc.workspaceId}::${doc.path}`}
        />
      </Suspense>
    );
  if (isSvgExt(ext) && !file.binary) {
    return (
      <ImageViewer
        svgSource={text}
        mimeType="image/svg+xml"
        byteSize={file.size}
        filePath={doc.path}
      />
    );
  }
  if (isImageExt(ext) || isImageMime(mime)) {
    return (
      <ImageViewer
        src={rawUrl}
        base64={rawUrl ? undefined : file.content}
        mimeType={mime || "image/png"}
        byteSize={file.size}
        filePath={doc.path}
      />
    );
  }
  if (isMediaExt(ext) || isMediaMime(mime)) {
    const mediaSrc =
      rawUrl || (file.content ? `data:${mime || "video/mp4"};base64,${file.content}` : "");
    return (
      <MediaViewer
        src={mediaSrc}
        mimeType={mime || "video/mp4"}
        filePath={doc.path}
        workspaceId={doc.workspaceId}
        canOpenExternal={!isLinked}
      />
    );
  }
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-sm text-muted-foreground">
      <span>{msg("Binary file — cannot display")}</span>
      {!isLinked && <OpenDefaultAppButton workspaceId={doc.workspaceId} path={doc.path} />}
    </div>
  );
}
