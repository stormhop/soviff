import { useMemo } from "react";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import math from "remark-math";
import katex from "rehype-katex";
import { msg } from "../../shared/i18n/use-translate";

type NotebookOutput = {
  output_type?: string;
  text?: string | string[];
  data?: Record<string, string | string[]>;
  ename?: string;
  evalue?: string;
  traceback?: string[];
};

type NotebookCell = {
  cell_type?: string;
  execution_count?: number | null;
  source?: string | string[];
  outputs?: NotebookOutput[];
};

type NotebookDocument = {
  cells?: NotebookCell[];
};

function joinLines(value?: string | string[]): string {
  if (!value) return "";
  return Array.isArray(value) ? value.join("") : value;
}

function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, "");
}

function NotebookCellOutput({ output }: { output: NotebookOutput }) {
  if (output.output_type === "stream") {
    return (
      <pre className="overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto] rounded bg-muted/40 px-3 py-2 font-mono text-xs whitespace-pre-wrap">
        {joinLines(output.text)}
      </pre>
    );
  }
  if (output.output_type === "error") {
    const trace = output.traceback?.length
      ? stripAnsi(output.traceback.join("\n"))
      : `${output.ename || "Error"}: ${output.evalue || ""}`;
    return (
      <pre className="overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto] rounded border border-destructive/30 bg-destructive/10 px-3 py-2 font-mono text-xs text-destructive whitespace-pre-wrap">
        {trace}
      </pre>
    );
  }
  const data = output.data;
  if (!data) return null;
  if (data["image/png"]) {
    const b64 = joinLines(data["image/png"]).replace(/\s/g, "");
    return <img alt={msg("Cell output")} src={`data:image/png;base64,${b64}`} className="max-w-full rounded" />;
  }
  if (data["image/jpeg"]) {
    const b64 = joinLines(data["image/jpeg"]).replace(/\s/g, "");
    return <img alt={msg("Cell output")} src={`data:image/jpeg;base64,${b64}`} className="max-w-full rounded" />;
  }
  if (data["image/svg+xml"]) {
    const svg = joinLines(data["image/svg+xml"]);
    return <img alt={msg("Cell output")} src={`data:image/svg+xml,${encodeURIComponent(svg)}`} className="max-w-full rounded" />;
  }
  if (data["text/plain"]) {
    return (
      <pre className="overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto] rounded bg-muted/40 px-3 py-2 font-mono text-xs whitespace-pre-wrap">
        {joinLines(data["text/plain"])}
      </pre>
    );
  }
  return null;
}

export function IpynbViewer({ text }: { text: string }) {
  const parsed = useMemo(() => {
    try {
      const doc = JSON.parse(text) as NotebookDocument;
      if (!Array.isArray(doc.cells)) return { error: msg("Invalid notebook format") };
      return { cells: doc.cells };
    } catch (e) {
      return { error: String(e) };
    }
  }, [text]);

  if ("error" in parsed) {
    return (
      <div className="editor-reader text-sm text-muted-foreground" role="alert">
        {parsed.error}
      </div>
    );
  }

  return (
    <div className="editor-reader space-y-4" data-ipynb-viewer>
      {parsed.cells.map((cell, index) => {
        const source = joinLines(cell.source);
        if (cell.cell_type === "markdown") {
          return (
            <div key={index} className="markdown-preview !p-0">
              <Markdown remarkPlugins={[gfm, math]} rehypePlugins={[katex]}>
                {source}
              </Markdown>
            </div>
          );
        }
        return (
          <div key={index} className="overflow-hidden rounded-lg border border-border bg-card/40">
            <div className="flex items-start gap-2 p-3">
              <span className="w-10 shrink-0 select-none font-mono text-xs text-muted-foreground">
                [{cell.execution_count ?? " "}]
              </span>
              <pre className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden [scrollbar-gutter:auto] font-mono text-xs leading-relaxed">
                <code>{source}</code>
              </pre>
            </div>
            {!!cell.outputs?.length && (
              <div className="space-y-2 border-t border-border bg-background/60 p-3 pl-[52px]">
                {cell.outputs.map((out, j) => (
                  <NotebookCellOutput key={j} output={out} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
