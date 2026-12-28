import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ImageOff, Loader2, Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { useTranslate } from "../../shared/i18n/use-translate";
import { fileName, formatByteSize } from "./file-types";

const ZOOM_STEP = 1.25;
const MIN_SCALE = 0.05;
const MAX_SCALE = 16;

export type ImageControls = {
  image: HTMLImageElement | null;
  percent: number;
  zoomIn?: () => void;
  zoomOut?: () => void;
  fit?: () => void;
  actualSize: () => void;
};

function parseSvgDimensions(svgText: string): { width: number; height: number } | null {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgText, "image/svg+xml");
    const svg = doc.querySelector("svg");
    if (!svg) return null;
    const widthAttr = parseFloat(svg.getAttribute("width") || "");
    const heightAttr = parseFloat(svg.getAttribute("height") || "");
    if (Number.isFinite(widthAttr) && widthAttr > 0 && Number.isFinite(heightAttr) && heightAttr > 0) {
      return { width: widthAttr, height: heightAttr };
    }
    const vb = svg.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
    if (vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
      return { width: vb[2], height: vb[3] };
    }
  } catch {}
  return null;
}

export function ImageViewer({
  src,
  base64,
  svgSource,
  mimeType = "image/png",
  byteSize,
  filePath,
  layout = "fill",
  renderToolbar,
  loading,
  onBackdropClick,
  overlay,
  locked = false,
}: {
  src?: string;
  base64?: string;
  svgSource?: string | null;
  mimeType?: string;
  byteSize?: number;
  filePath: string;
  layout?: "fill" | "intrinsic";
  renderToolbar?: (controls: ImageControls) => ReactNode;
  loading?: boolean;
  onBackdropClick?: () => void;
  overlay?: ReactNode;
  locked?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [svgUrl, setSvgUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [errorUrl, setErrorUrl] = useState<string | null>(null);
  const { msg } = useTranslate();
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [mode, setMode] = useState<"fit" | "manual">("fit");
  const [manualScale, setManualScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const name = fileName(filePath);
  const cleanedBase64 = useMemo(() => (base64 ? base64.replace(/\s/g, "") : ""), [base64]);

  useEffect(() => {
    if (!svgSource) {
      setSvgUrl(null);
      return;
    }
    const url = URL.createObjectURL(new Blob([svgSource], { type: "image/svg+xml" }));
    setSvgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [svgSource]);

  const svgDimensions = useMemo(() => (svgSource ? parseSvgDimensions(svgSource) : null), [svgSource]);

  const previewUrl = useMemo(() => {
    if (svgSource) return svgUrl;
    if (src) return src;
    if (cleanedBase64) return `data:${mimeType};base64,${cleanedBase64}`;
    return null;
  }, [svgSource, svgUrl, src, cleanedBase64, mimeType]);

  const imageSize = svgDimensions ?? naturalSize;

  useLayoutEffect(() => {
    setErrorUrl(null);
    setNaturalSize(null);
    setMode("fit");
    setManualScale(1);
    setOffset({ x: 0, y: 0 });
  }, [previewUrl]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || layout === "intrinsic") return;
    const update = () => {
      setContainerSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout]);

  const fitScale = useMemo(() => {
    if (!imageSize || !containerSize.width || !containerSize.height) return 1;
    const pad = 32;
    const availW = Math.max(1, containerSize.width - pad);
    const availH = Math.max(1, containerSize.height - pad);
    return Math.min(1, availW / imageSize.width, availH / imageSize.height);
  }, [imageSize, containerSize]);

  const scale = mode === "fit" ? fitScale : manualScale;
  const percent = Math.round(scale * 100);
  const isFitted = mode === "fit";
  const canZoomIn = scale < MAX_SCALE - 0.001;
  const canZoomOut = scale > MIN_SCALE + 0.001;

  const zoomBy = useCallback(
    (factor: number) => {
      setManualScale((prev) => {
        const base = mode === "fit" ? fitScale : prev;
        return Math.min(MAX_SCALE, Math.max(MIN_SCALE, base * factor));
      });
      setMode("manual");
    },
    [mode, fitScale],
  );

  const fit = useCallback(() => {
    setMode("fit");
    setOffset({ x: 0, y: 0 });
  }, []);

  useLayoutEffect(() => {
    if (locked) fit();
  }, [locked, fit]);

  const showActualSize = useCallback(() => {
    setMode("manual");
    setManualScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const wheelRef = useRef({ zoomBy, canPan: false, hasImage: false });
  wheelRef.current = { zoomBy, canPan: mode === "manual", hasImage: !!imageSize && !locked };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || layout === "intrinsic") return;
    const onWheel = (e: WheelEvent) => {
      const state = wheelRef.current;
      if (!state.hasImage) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        state.zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
        return;
      }
      if (!state.canPan) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const sideways = e.shiftKey && e.deltaX === 0;
      const dx = (sideways ? e.deltaY : e.deltaX) * unit;
      const dy = sideways ? 0 : e.deltaY * unit;
      setOffset((prev) => ({ x: prev.x - dx, y: prev.y - dy }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [layout]);

  const sizeLabel = useMemo(() => {
    if (svgSource) return formatByteSize(new Blob([svgSource]).size);
    if (byteSize !== undefined) return formatByteSize(byteSize);
    if (cleanedBase64) return formatByteSize(Math.floor((cleanedBase64.length * 3) / 4));
    return "";
  }, [svgSource, byteSize, cleanedBase64]);

  const hasError = !!previewUrl && errorUrl === previewUrl;

  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
    }
  };

  if (layout === "intrinsic") {
    return (
      <div className="relative flex justify-center bg-muted/20 p-4" data-image-viewer>
        {hasError || !previewUrl ? (
          <div className="flex flex-col items-center justify-center gap-2 p-6 text-xs text-muted-foreground">
            <ImageOff className="size-8" />
            <span>{msg("Unable to preview image")}</span>
          </div>
        ) : (
          <img
            src={previewUrl}
            alt={name}
            className="block h-auto max-h-none max-w-full object-contain"
            onLoad={handleLoad}
            onError={() => setErrorUrl(previewUrl)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col outline-none" data-image-viewer
      tabIndex={renderToolbar ? -1 : undefined}
      onKeyDown={event => {
        if (!renderToolbar || !imageSize || locked || event.altKey || event.metaKey || event.ctrlKey) return;
        if (event.key === "+" || event.key === "=") zoomBy(ZOOM_STEP);
        else if (event.key === "-") zoomBy(1 / ZOOM_STEP);
        else if (event.key === "0") fit();
        else return;
        event.preventDefault();
      }}>
      {renderToolbar?.({
        image: imageSize && !hasError ? imageRef.current : null,
        percent,
        zoomIn: imageSize && !locked && canZoomIn ? () => zoomBy(ZOOM_STEP) : undefined,
        zoomOut: imageSize && !locked && canZoomOut ? () => zoomBy(1 / ZOOM_STEP) : undefined,
        fit: imageSize && !isFitted ? fit : undefined,
        actualSize: showActualSize,
      })}
      <div
        ref={containerRef}
        className={
          "relative min-h-0 flex-1 overflow-hidden select-none " +
          (onBackdropClick ? "" : "bg-muted/20 ") +
          (dragging ? "cursor-grabbing" : mode === "manual" ? "cursor-grab" : "cursor-default")
        }
        onClick={event => {
          if (event.target === event.currentTarget) onBackdropClick?.();
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || mode !== "manual") return;
          if (onBackdropClick && e.target !== imageRef.current) return;
          (onBackdropClick ? imageRef.current : e.currentTarget)?.setPointerCapture(e.pointerId);
          setDragging(true);
          dragOrigin.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
        }}
        onPointerMove={(e) => {
          const origin = dragOrigin.current;
          if (!origin) return;
          setOffset({
            x: origin.ox + (e.clientX - origin.x),
            y: origin.oy + (e.clientY - origin.y),
          });
        }}
        onPointerUp={() => {
          dragOrigin.current = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          dragOrigin.current = null;
          setDragging(false);
        }}
        onDoubleClick={() => {
          if (!imageSize || locked) return;
          if (isFitted && percent !== 100) showActualSize();
          else fit();
        }}
      >
        {loading ? (
          <div className="loading-cue pointer-events-none absolute inset-0 grid place-items-center" role="status" aria-label={msg("Loading…")}>
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : hasError || !previewUrl ? (
          <div
            role="alert"
            className={"pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 p-8 text-sm " + (onBackdropClick ? "text-on-scrim" : "text-muted-foreground")}
          >
            <ImageOff className="size-10" />
            <div>{msg("Unable to preview image")}</div>
            {!renderToolbar && <div className="max-w-md break-all text-center text-xs">{name}</div>}
          </div>
        ) : (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className="relative flex shrink-0 items-center justify-center"
              style={imageSize
                ? { width: imageSize.width * scale, height: imageSize.height * scale, transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }
                : { width: "calc(100% - 32px)", height: "calc(100% - 32px)" }}
            >
              <img
                ref={imageRef}
                src={previewUrl}
                alt={name}
                draggable={false}
                onLoad={handleLoad}
                onError={() => setErrorUrl(previewUrl)}
                className={"pointer-events-auto block object-contain " + (imageSize ? "size-full" : "max-h-full max-w-full")}
              />
              {imageSize && overlay && <div className="pointer-events-auto absolute inset-0">{overlay}</div>}
            </div>
          </div>
        )}
      </div>
      {!renderToolbar && <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="rounded p-1 hover:bg-accent hover:text-foreground disabled:opacity-50"
            onClick={() => zoomBy(1 / ZOOM_STEP)}
            disabled={!canZoomOut}
            aria-label={msg("Zoom out")}
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className="rounded p-1 hover:bg-accent hover:text-foreground disabled:opacity-50"
            onClick={fit}
            disabled={isFitted}
            aria-label={msg("Fit to view")}
          >
            <Maximize2 size={14} />
          </button>
          <button
            type="button"
            className="rounded p-1 hover:bg-accent hover:text-foreground disabled:opacity-50"
            onClick={() => zoomBy(ZOOM_STEP)}
            disabled={!canZoomIn}
            aria-label={msg("Zoom in")}
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="ml-1 rounded px-1 tabular-nums hover:bg-accent hover:text-foreground disabled:hover:bg-transparent"
            onClick={showActualSize}
            disabled={!imageSize || percent === 100}
            aria-label={msg("Actual size")}
          >
            {imageSize ? `${percent}%` : "—"}
          </button>
        </div>
        <span className="min-w-0 truncate">
          {name}
        </span>
        {imageSize && (
          <span>
            {Math.round(imageSize.width)} x {Math.round(imageSize.height)}
          </span>
        )}
        {sizeLabel && <span>{sizeLabel}</span>}
      </div>}
    </div>
  );
}
