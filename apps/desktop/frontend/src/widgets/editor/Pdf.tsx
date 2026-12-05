import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useRef, useState } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
GlobalWorkerOptions.workerSrc = worker;
export default function Pdf({
  data,
  binary,
}: {
  data: string;
  binary: boolean;
}) {
  const [pdf, set] = useState<PDFDocumentProxy>(),
    [page, select] = useState(1),
    [error, fail] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let live = true;
    const task = getDocument({
      data: binary
        ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
        : new TextEncoder().encode(data),
    });
    void task.promise
      .then((p) => {
        if (live) set(p);
      })
      .catch((e) => {
        if (live) fail(String(e));
      });
    return () => {
      live = false;
      void task.destroy();
    };
  }, [data, binary]);
  useEffect(() => {
    if (!pdf) return;
    let live = true,
      cancel = () => {};
    void pdf
      .getPage(page)
      .then((p) => {
        if (!live) return;
        const node = canvas.current!,
          viewport = p.getViewport({ scale: 1.5 });
        node.width = viewport.width;
        node.height = viewport.height;
        const render = p.render({ canvas: node, viewport });
        cancel = () => render.cancel();
        return render.promise;
      })
      .catch((e) => {
        if (live) fail(String(e));
      });
    return () => {
      live = false;
      cancel();
    };
  }, [pdf, page]);
  return (
    <div className="editor-reader">
      <button disabled={page <= 1} onClick={() => select(page - 1)}>{msg("Previous")}</button>{" "}
      {page} / {pdf?.numPages || "…"}{" "}
      <button
        disabled={!pdf || page >= pdf.numPages}
        onClick={() => select(page + 1)}
      >
        {msg("Next")}
      </button>
      {error}
      <canvas ref={canvas} />
    </div>
  );
}
