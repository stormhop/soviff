import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { nativeWindow, osPlatform } from "../../../app/platform";
import { ShellTitlebar, ShellStatusBar } from "./ShellChrome";
import "./chrome.css";
import {
  ToastStack,
  type ToastItem,
} from "../../../shared/ui/ToastNotifications";

export type ShellColumn = {
  id: string;
  kind: "side" | "main" | "dock";
  open?: boolean;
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

type PanelPhase = "open" | "entering" | "closing" | "closed";

const PANEL_CLOSE_MS = 220;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function usePanelPhase(open: boolean): PanelPhase {
  const [phase, setPhase] = useState<PanelPhase>(() =>
    open ? "open" : "closed",
  );

  useLayoutEffect(() => {
    const reduced = prefersReducedMotion();
    if (open) {
      if (reduced) {
        setPhase("open");
        return;
      }
      setPhase((prev) => (prev === "open" ? "open" : "entering"));
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          setPhase("open");
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      };
    }

    if (reduced) {
      setPhase("closed");
      return;
    }
    setPhase((prev) => (prev === "closed" ? "closed" : "closing"));
    const timer = window.setTimeout(() => {
      setPhase("closed");
    }, PANEL_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  return phase;
}

function ShellColumnView({
  col,
  colW,
  isOverlay,
  dragging,
  onStartResize,
}: {
  col: ShellColumn;
  colW?: number;
  isOverlay: boolean;
  dragging: boolean;
  onStartResize: (col: ShellColumn, startX: number) => void;
}) {
  const isAnimatedPanel = col.kind === "side" || col.kind === "dock";
  const isOpen = col.open !== false;
  const phase = usePanelPhase(isAnimatedPanel ? isOpen : true);

  if (isAnimatedPanel && phase === "closed") {
    return null;
  }

  const collapsed =
    isAnimatedPanel && (phase === "entering" || phase === "closing");
  const cls = [
    "col",
    `col-${col.kind}`,
    isOverlay ? "overlay" : "",
    dragging ? "resizing" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const style = colW
    ? isOverlay
      ? { width: `${colW}px` }
      : { width: collapsed ? "0px" : `${colW}px` }
    : undefined;

  const toolbarContent =
    typeof col.toolbar === "function"
      ? col.toolbar({ overlay: isOverlay })
      : col.toolbar;

  return (
    <section
      className={cls}
      style={style}
      data-panel-state={isAnimatedPanel ? phase : undefined}
      aria-hidden={collapsed || undefined}
      inert={collapsed || undefined}
    >
      {isAnimatedPanel && colW ? (
        <div className="col-inner" style={{ width: `${colW}px` }}>
          {toolbarContent !== null && (
            <header className="tb">{toolbarContent}</header>
          )}
          {col.body}
        </div>
      ) : (
        <>
          {toolbarContent !== null && (
            <header className="tb">{toolbarContent}</header>
          )}
          {col.body}
        </>
      )}
      {col.onResize && !collapsed && (
        <div
          className={`resizer ${dragging ? "dragging" : ""}`}
          onMouseDown={(e) => {
            e.preventDefault();
            onStartResize(col, e.clientX);
          }}
        />
      )}
    </section>
  );
}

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
  const sideOpen = Boolean(sideCol && sideCol.open !== false);
  const dockOpen = Boolean(dockCol && dockCol.open !== false);

  const mainCol = columns.find((col) => col.kind === "main");
  const minMainWidth = mainCol?.minWidth ?? 420;
  const dockMin = dockCol?.minWidth ?? 280;
  const dockMax = dockCol?.maxWidth ?? 640;
  const fitDock = mainCol?.minWidth !== undefined;
  const sideBudget =
    winWidth - minMainWidth - (fitDock && dockOpen ? dockMin : 0);
  const sideMin = sideCol?.minWidth ?? 220;
  const sideMax = sideCol?.maxWidth ?? 380;
  const effectiveSideW = sideCol
    ? Math.max(
        sideMin,
        Math.min(sideCol.width ?? 268, sideMax, Math.max(sideMin, sideBudget)),
      )
    : 0;
  const layoutSideW = sideOpen ? effectiveSideW : 0;

  const availForDock = winWidth - layoutSideW - minMainWidth;
  const autoOverlayDock = Boolean(
    dockCol &&
    availForDock <
      (fitDock
        ? dockMin
        : Math.max(dockMin, Math.min(dockCol.width ?? 480, dockMax))),
  );
  const effectiveDockW = dockCol
    ? autoOverlayDock
      ? Math.max(
          dockMin,
          Math.min(
            dockCol.width ?? 420,
            Math.round(winWidth * 0.52),
            winWidth - 72,
          ),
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
          Math.max(
            minW,
            winWidth -
              (dockOpen && !autoOverlayDock ? dockMin : 0) -
              minMainWidth,
          ),
        )
      : autoOverlayDock
        ? Math.min(baseMaxW, Math.max(minW, Math.round(winWidth * 0.55)))
        : Math.min(
            baseMaxW,
            Math.max(minW, winWidth - layoutSideW - minMainWidth),
          );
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
      {sideCol?.id !== "sidebar" && <header className="shell-page-title"><ShellTitlebar toggle={false} /></header>}
      <div className="cols">
        {columns.map((col) => {
          const isOverlay =
            col.kind === "dock" && (col.overlay ?? autoOverlayDock);
          const colW =
            col.kind === "side"
              ? effectiveSideW
              : col.kind === "dock"
                ? effectiveDockW
                : undefined;
          return (
            <ShellColumnView
              key={col.id}
              col={col}
              colW={colW}
              isOverlay={isOverlay}
              dragging={draggingId === col.id}
              onStartResize={startResize}
            />
          );
        })}
      </div>
      <ShellStatusBar />
      {overlays}
      <ToastStack items={toasts} onDismiss={onDismissToast ?? (() => {})} />
    </div>
  );
}
