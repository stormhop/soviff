import { useEffect, useRef, useState, type ReactNode } from "react";
import { nativeWindow, osPlatform } from "../../app/platform";
import { TooltipLayer } from "./Tooltip";
import { ToastStack, type ToastItem } from "./Toast";

export type ShellColumn = {
  id: string;
  kind: "side" | "main" | "dock";
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  onResize?: (width: number) => void;
  overlay?: boolean;
  toolbar: ReactNode | ((ctx: { overlay: boolean }) => ReactNode);
  body: ReactNode;
};

type AppShellProps = {
  columns: ShellColumn[];
  frame?: "csd" | "system";
  codeFontSize?: number;
  toasts?: ToastItem[];
  onDismissToast?: (id: string) => void;
  overlays?: ReactNode;
};

const MIN_MAIN_W = 440;

export function AppShell({
  columns,
  frame = "csd",
  codeFontSize = 12,
  toasts = [],
  onDismissToast,
  overlays,
}: AppShellProps) {
  const winRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [winWidth, setWinWidth] = useState(() => window.innerWidth);

  useEffect(() => {
    const el = winRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setWinWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sideCol = columns.find((c) => c.kind === "side");
  const dockCol = columns.find((c) => c.kind === "dock");

  const sideMin = sideCol?.minWidth ?? 210;
  const sideMax = sideCol?.maxWidth ?? 380;
  const effectiveSideW = sideCol
    ? Math.max(
        sideMin,
        Math.min(sideCol.width ?? 268, sideMax, Math.max(sideMin, winWidth - MIN_MAIN_W)),
      )
    : 0;

  const dockMin = dockCol?.minWidth ?? 340;
  const dockMax = dockCol?.maxWidth ?? 640;
  const availForDock = winWidth - effectiveSideW - MIN_MAIN_W;
  const autoOverlayDock = Boolean(dockCol && availForDock < Math.max(dockMin, Math.min(dockCol.width ?? 480, dockMax)));
  const effectiveDockW = dockCol
    ? autoOverlayDock
      ? Math.max(
          280,
          Math.min(dockCol.width ?? 420, Math.round(winWidth * 0.52), winWidth - 72),
        )
      : Math.max(dockMin, Math.min(dockCol.width ?? 480, dockMax, availForDock))
    : 0;

  function startResize(col: ShellColumn, startX: number) {
    if (!col.onResize) return;
    const isSide = col.kind === "side";
    const startW = isSide ? effectiveSideW : effectiveDockW;
    const minW = col.minWidth ?? (isSide ? 210 : 340);
    const baseMaxW = col.maxWidth ?? (isSide ? 380 : 640);
    const dynMaxW = isSide
      ? Math.min(
          baseMaxW,
          Math.max(minW, winWidth - (dockCol && !autoOverlayDock ? dockMin : 0) - MIN_MAIN_W),
        )
      : autoOverlayDock
        ? Math.min(baseMaxW, Math.max(minW, Math.round(winWidth * 0.55)))
        : Math.min(baseMaxW, Math.max(minW, winWidth - effectiveSideW - MIN_MAIN_W));
    const dir = col.kind === "dock" ? -1 : 1;
    setDraggingId(col.id);
    document.body.style.cursor = "col-resize";

    const onMove = (e: MouseEvent) => {
      const next = Math.max(
        minW,
        Math.min(dynMaxW, Math.round(startW + (e.clientX - startX) * dir)),
      );
      col.onResize?.(next);
    };
    const onUp = () => {
      setDraggingId(null);
      document.body.style.cursor = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  return (
    <div
      ref={winRef}
      className="hk-window"
      data-os={osPlatform}
      data-native={String(nativeWindow)}
      data-frame={frame}
      style={{ ["--code-fs" as string]: `${codeFontSize}px` }}
    >
      <div className="cols">
        {columns.map((col, idx) => {
          const isOverlay = col.kind === "dock" && (col.overlay ?? autoOverlayDock);
          const isFirst = idx === 0;
          const isLast = idx === columns.length - 1;
          const cls = [
            "col",
            `col-${col.kind}`,
            isOverlay ? "overlay" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const colW =
            col.kind === "side"
              ? effectiveSideW
              : col.kind === "dock"
                ? effectiveDockW
                : undefined;
          const style = colW ? { width: `${colW}px` } : undefined;
          const tbCls = [
            "tb",
            isFirst ? "first" : "",
            isLast ? "last" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const toolbarContent =
            typeof col.toolbar === "function" ? col.toolbar({ overlay: isOverlay }) : col.toolbar;

          return (
            <section key={col.id} className={cls} style={style}>
              <header className={tbCls}>{toolbarContent}</header>
              {col.body}
              {col.onResize && (
                <div
                  className={`resizer ${draggingId === col.id ? "dragging" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    startResize(col, e.clientX);
                  }}
                />
              )}
            </section>
          );
        })}
      </div>
      {overlays}
      <TooltipLayer />
      <ToastStack items={toasts} onDismiss={onDismissToast ?? (() => {})} />
    </div>
  );
}
