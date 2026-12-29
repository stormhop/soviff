import { useCallback, useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import type { EventBus, PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import { ChevronDown, ChevronUp, FileWarning, Maximize2, Search, X, ZoomIn, ZoomOut } from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { fileName } from "./file-types";

pdfjsLib.GlobalWorkerOptions.workerSrc = worker;
(globalThis as { pdfjsLib?: typeof pdfjsLib }).pdfjsLib ??= pdfjsLib;

const MIN_SCALE = 0.25;
const MAX_SCALE = 5;
const ZOOM_STEP = 1.25;
const LAYERED_PAGE_RADIUS = 8;
const SCALE_STORAGE_KEY = "soviff.pdf.scale-preferences.v1";

type ScalePref = "page-width" | number;

function readScalePref(key: string): ScalePref | null {
  try {
    const raw = localStorage.getItem(SCALE_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, unknown>;
    const val = map[key];
    if (val === "page-width" || (typeof val === "number" && Number.isFinite(val))) return val;
  } catch {}
  return null;
}

function writeScalePref(key: string, pref: ScalePref) {
  try {
    const raw = localStorage.getItem(SCALE_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, ScalePref>) : {};
    map[key] = pref;
    const entries = Object.entries(map);
    const trimmed = entries.length > 200 ? Object.fromEntries(entries.slice(-200)) : map;
    localStorage.setItem(SCALE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {}
}

function applyScalePref(viewer: PDFViewer, pref: ScalePref) {
  if (pref === "page-width") {
    viewer.currentScaleValue = "page-width";
  } else {
    viewer.currentScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, pref));
  }
}

function prioritizeScrollingPages(viewer: PDFViewer, container: HTMLElement, signal: AbortSignal) {
  const queue = viewer.renderingQueue;
  if (!queue) return;
  const priority = queue.getHighestPriority.bind(queue);
  let top = container.scrollTop;
  let time = performance.now();
  let fastUntil = 0;
  container.addEventListener("scroll", () => {
    const now = performance.now();
    const distance = Math.abs(container.scrollTop - top);
    const elapsed = Math.max(1, now - time);
    if (distance * 1000 > 2 * container.clientHeight * elapsed) fastUntil = now + 80;
    top = container.scrollTop;
    time = now;
  }, { passive: true, signal });
  queue.getHighestPriority = (visible, views, down, extra, ignoreDetails) => {
    const fast = performance.now() < fastUntil;
    return priority(visible, views, down, extra || fast, ignoreDetails || fast);
  };
}

function layerNearbyPages(viewer: PDFViewer, eventBus: EventBus, signal: AbortSignal) {
  let layered = new Set<HTMLElement>();
  eventBus.on("updateviewarea", ({ location }: { location: { pageNumber: number } }) => {
    const next = new Set<HTMLElement>();
    const last = Math.min(viewer.pagesCount, location.pageNumber + LAYERED_PAGE_RADIUS);
    for (let page = Math.max(1, location.pageNumber - LAYERED_PAGE_RADIUS); page <= last; page++) {
      const div: HTMLElement | undefined = viewer.getPageView(page - 1)?.div;
      if (!div) continue;
      next.add(div);
      if (!layered.has(div)) div.dataset.layered = "";
    }
    for (const div of layered) if (!next.has(div)) delete div.dataset.layered;
    layered = next;
  }, { signal });
}

function PdfFindBar({
  isOpen,
  onClose,
  eventBusRef,
}: {
  isOpen: boolean;
  onClose: () => void;
  eventBusRef: React.RefObject<EventBus | null>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const [total, setTotal] = useState(0);

  const dispatchFind = useCallback(
    (type: string, findPrevious = false) => {
      const bus = eventBusRef.current;
      if (!bus || !query) return;
      bus.dispatch("find", {
        source: null,
        type,
        query,
        highlightAll: true,
        caseSensitive: false,
        entireWord: false,
        findPrevious,
      });
    },
    [eventBusRef, query],
  );

  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isOpen]);

  useEffect(() => {
    const bus = eventBusRef.current;
    if (!bus || !isOpen) return;
    const onCount = (e: { matchesCount: { current: number; total: number } }) => {
      setCurrent(e.matchesCount.current);
      setTotal(e.matchesCount.total);
    };
    bus.on("updatefindmatchescount", onCount);
    bus.on("updatefindcontrolstate", onCount);
    return () => {
      bus.off("updatefindmatchescount", onCount);
      bus.off("updatefindcontrolstate", onCount);
    };
  }, [eventBusRef, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (query) {
      dispatchFind("");
    } else {
      setCurrent(0);
      setTotal(0);
      eventBusRef.current?.dispatch("findbarclose", { source: null });
    }
  }, [query, isOpen, dispatchFind, eventBusRef]);

  if (!isOpen) return null;

  return (
    <div
      className="absolute top-3 right-5 z-20 flex items-center gap-1 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-popover-foreground shadow-lg"
      style={{ width: 300 }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
        else if (e.key === "Enter" && e.shiftKey) dispatchFind("again", true);
        else if (e.key === "Enter") dispatchFind("again", false);
      }}
    >
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={msg("Find in page…")}
        className="min-w-0 flex-1 border-none bg-transparent text-xs outline-none placeholder:text-muted-foreground"
      />
      {query && (
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {total > 0 ? `${current} / ${total}` : msg("No matches")}
        </span>
      )}
      <div className="mx-0.5 h-4 w-px bg-border" />
      <button
        type="button"
        className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
        disabled={!total}
        onClick={() => dispatchFind("again", true)}
        aria-label={msg("Previous match")}
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
        disabled={!total}
        onClick={() => dispatchFind("again", false)}
        aria-label={msg("Next match")}
      >
        <ChevronDown size={14} />
      </button>
      <button
        type="button"
        className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={onClose}
        aria-label={msg("Close")}
      >
        <X size={14} />
      </button>
    </div>
  );
}

export default function Pdf({
  data,
  binary,
  src,
  filePath = "document.pdf",
  preferenceKey,
}: {
  data?: string;
  binary?: boolean;
  src?: string;
  filePath?: string;
  preferenceKey?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerDivRef = useRef<HTMLDivElement>(null);
  const eventBusRef = useRef<EventBus | null>(null);
  const viewerRef = useRef<PDFViewer | null>(null);
  const scalePrefRef = useRef<ScalePref>("page-width");

  const [scale, setScale] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [findOpen, setFindOpen] = useState(false);

  const name = fileName(filePath);
  const prefKey = preferenceKey || filePath;

  const saveScalePref = useCallback(
    (pref: ScalePref) => {
      scalePrefRef.current = pref;
      writeScalePref(prefKey, pref);
    },
    [prefKey],
  );

  useEffect(() => {
    const container = containerRef.current;
    const viewerDiv = viewerDivRef.current;
    if (!container || !viewerDiv) return;

    let disposed = false;
    setError(null);
    scalePrefRef.current = readScalePref(prefKey) ?? "page-width";

    const abort = new AbortController();
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let ro: ResizeObserver | null = null;
    let eventBus: EventBus | null = null;
    let viewer: PDFViewer | null = null;
    let task: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    let onScaleChanging: ((e: { scale: number }) => void) | null = null;
    let onPagesInit: (() => void) | null = null;

    void import("pdfjs-dist/legacy/web/pdf_viewer.mjs")
      .then(({ EventBus: PdfEventBus, PDFFindController, PDFLinkService, PDFViewer: PdfJsViewer }) => {
        if (disposed) return;
        eventBus = new PdfEventBus();
        const linkService = new PDFLinkService({ eventBus });
        const findController = new PDFFindController({ linkService, eventBus });
        viewer = new PdfJsViewer({
          container,
          viewer: viewerDiv,
          eventBus,
          linkService,
          findController,
          textLayerMode: 1,
          removePageBorders: true,
          maxCanvasPixels: 4_194_304,
          abortSignal: abort.signal,
        } as ConstructorParameters<typeof PdfJsViewer>[0]);
        linkService.setViewer(viewer);
        prioritizeScrollingPages(viewer, container, abort.signal);
        layerNearbyPages(viewer, eventBus, abort.signal);
        eventBusRef.current = eventBus;
        viewerRef.current = viewer;

        onScaleChanging = (e: { scale: number }) => {
          if (!disposed) setScale(e.scale);
        };
        onPagesInit = () => {
          if (!disposed && viewer) applyScalePref(viewer, scalePrefRef.current);
        };
        eventBus.on("scalechanging", onScaleChanging);
        eventBus.on("pagesinit", onPagesInit);

        const onWheel = (e: WheelEvent) => {
          if (!viewer || (!e.ctrlKey && !e.metaKey)) return;
          e.preventDefault();
          const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
          const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, viewer.currentScale * factor));
          viewer.currentScale = next;
          saveScalePref(next);
        };
        container.addEventListener("wheel", onWheel, { passive: false, signal: abort.signal });

        ro = new ResizeObserver(() => {
          if (resizeTimer) clearTimeout(resizeTimer);
          resizeTimer = setTimeout(() => {
            resizeTimer = null;
            if (
              !disposed &&
              viewer &&
              container.clientWidth > 0 &&
              viewer.pagesCount > 0 &&
              scalePrefRef.current === "page-width"
            ) {
              viewer.currentScaleValue = "page-width";
            }
          }, 120);
        });
        ro.observe(container, { box: "border-box" });

        if (src) {
          task = pdfjsLib.getDocument({ url: src });
        } else if (data) {
          const cleaned = data.replace(/\s/g, "");
          const bytes = binary
            ? Uint8Array.from(atob(cleaned), (c) => c.charCodeAt(0))
            : new TextEncoder().encode(data);
          task = pdfjsLib.getDocument({ data: bytes });
        }

        if (task) {
          return task.promise.then((doc) => {
            if (disposed || !viewer) return;
            viewer.setDocument(doc);
            linkService.setDocument(doc);
            findController.setDocument(doc);
          });
        }
      })
      .catch((e) => {
        if (!disposed) setError(String(e));
      });

    return () => {
      disposed = true;
      ro?.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
      if (eventBus && onScaleChanging) eventBus.off("scalechanging", onScaleChanging);
      if (eventBus && onPagesInit) eventBus.off("pagesinit", onPagesInit);
      eventBusRef.current = null;
      viewerRef.current = null;
      setFindOpen(false);
      if (viewer) {
        try {
          viewer.setDocument(null as never);
        } catch {}
      }
      abort.abort();
      void viewer?.l10n?.destroy().catch(() => {});
      if (task) void task.destroy();
    };
  }, [src, data, binary, prefKey, saveScalePref]);

  const zoom = useCallback(
    (direction: "in" | "out") => {
      const viewer = viewerRef.current;
      if (!viewer) return;
      const factor = direction === "in" ? ZOOM_STEP : 1 / ZOOM_STEP;
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, viewer.currentScale * factor));
      viewer.currentScale = next;
      saveScalePref(next);
    },
    [saveScalePref],
  );

  const fitToWidth = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    applyScalePref(viewer, "page-width");
    saveScalePref("page-width");
  }, [saveScalePref]);

  const closeFind = useCallback(() => {
    eventBusRef.current?.dispatch("findbarclose", { source: null });
    setFindOpen(false);
  }, []);

  const percent = Math.round(scale * 100);

  return (
    <div
      ref={rootRef}
      className="flex h-full min-h-0 flex-1 flex-col"
      data-pdf-viewer
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          e.stopPropagation();
          setFindOpen(true);
        } else if ((e.metaKey || e.ctrlKey) && (e.key === "=" || e.key === "+")) {
          e.preventDefault();
          zoom("in");
        } else if ((e.metaKey || e.ctrlKey) && e.key === "-") {
          e.preventDefault();
          zoom("out");
        } else if ((e.metaKey || e.ctrlKey) && e.key === "0") {
          e.preventDefault();
          fitToWidth();
        }
      }}
    >
      <div className="relative flex flex-1 flex-col overflow-hidden">
        <PdfFindBar isOpen={findOpen} onClose={closeFind} eventBusRef={eventBusRef} />
        <div style={{ all: "revert" }}>
          <div
            ref={containerRef}
            tabIndex={0}
            className="pdf-viewer-scroll scrollbar-sleek absolute inset-0 overflow-auto outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <div ref={viewerDivRef} className="pdfViewer" />
          </div>
        </div>
        {error && (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background p-8 text-sm text-muted-foreground"
          >
            <FileWarning size={40} />
            <div>{error}</div>
            <div className="max-w-md break-all text-center text-xs">{name}</div>
          </div>
        )}
      </div>
      <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="rounded p-1 hover:bg-accent hover:text-foreground disabled:opacity-50"
            onClick={() => zoom("out")}
            disabled={scale <= MIN_SCALE + 0.001}
            aria-label={msg("Zoom out")}
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="rounded p-1 hover:bg-accent hover:text-foreground"
            onClick={fitToWidth}
            aria-label={msg("Fit to width")}
          >
            <Maximize2 size={14} />
          </button>
          <button
            type="button"
            className="rounded p-1 hover:bg-accent hover:text-foreground disabled:opacity-50"
            onClick={() => zoom("in")}
            disabled={scale >= MAX_SCALE - 0.001}
            aria-label={msg("Zoom in")}
          >
            <ZoomIn size={14} />
          </button>
          <span className="ml-1 tabular-nums">{percent}%</span>
        </div>
        <button
          type="button"
          className="rounded p-1 hover:bg-accent hover:text-foreground"
          onClick={() => setFindOpen(true)}
          aria-label={msg("Find in PDF")}
        >
          <Search size={14} />
        </button>
        <span className="min-w-0 truncate">
          {name}
        </span>
        <span>{msg("PDF preview")}</span>
      </div>
    </div>
  );
}
