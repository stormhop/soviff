import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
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
  showPageTitlebarContent?: boolean;
  frame?: "csd" | "system";
  codeFontSize?: number;
  toasts?: ToastItem[];
  onDismissToast?: (id: string) => void;
  mainOverlay?: ReactNode;
  dismissMainOverlay?: () => void;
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
  covered,
  onStartResize,
}: {
  col: ShellColumn;
  colW?: number;
  isOverlay: boolean;
  covered: boolean;
  onStartResize: (col: ShellColumn, event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const isAnimatedPanel = (col.kind === "side" && col.id !== "sidebar" && col.id !== "settings-nav") || col.kind === "dock";
  const isOpen = col.open !== false;
  const phase = usePanelPhase(isAnimatedPanel ? isOpen : true);

  if ((col.id === "sidebar" && !isOpen) || (isAnimatedPanel && phase === "closed")) {
    return null;
  }

  const collapsed =
    isAnimatedPanel && (phase === "entering" || phase === "closing");
  const cls = [
    "col",
    `col-${col.kind}`,
    isOverlay ? "overlay" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const width = colW ? `var(--panel-draft-width, ${colW}px)` : undefined;

  const toolbarContent =
    typeof col.toolbar === "function"
      ? col.toolbar({ overlay: isOverlay })
      : col.toolbar;

  return (
    <section
      className={cls}
      style={{ width: collapsed && !isOverlay ? "0px" : width }}
      data-panel-state={isAnimatedPanel ? phase : undefined}
      aria-hidden={collapsed || covered || undefined}
      inert={collapsed || covered || undefined}
    >
      {isAnimatedPanel && colW ? (
        <div className="col-inner" style={{ width }}>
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
          className="resizer"
          onPointerDown={(event) => onStartResize(col, event)}
        />
      )}
    </section>
  );
}

export function AppShell({
  columns,
  showPageTitlebarContent = true,
  frame = "csd",
  codeFontSize = 12,
  toasts = [],
  onDismissToast,
  mainOverlay,
  dismissMainOverlay,
  overlays,
}: AppShellProps) {
  const winRef = useRef<HTMLDivElement>(null);
  const colsRef = useRef<HTMLDivElement>(null);
  const cancelResize = useRef<(() => void) | null>(null);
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
  const workspaceSidebar = sideCol?.id === "sidebar";
  const dockOpen = Boolean(dockCol && dockCol.open !== false);

  const mainCol = columns.find((col) => col.kind === "main");
  useLayoutEffect(() => () => cancelResize.current?.(), [
    sideCol?.id, dockCol?.id, mainCol?.id, sideOpen, dockOpen, winWidth,
  ]);

  const minMainWidth = mainCol?.minWidth ?? 420;
  const dockMin = dockCol?.minWidth ?? 280;
  const dockMax = dockCol?.maxWidth ?? 640;
  const fitDock = mainCol?.minWidth !== undefined;
  const sideBudget =
    winWidth - minMainWidth - (fitDock && dockOpen ? dockMin : 0);
  const sideMin = sideCol?.minWidth ?? 220;
  const sideMax = sideCol?.maxWidth ?? 380;
  const sideLimit = Math.max(sideMin, Math.min(sideMax, sideBudget));
  const effectiveSideW = sideCol
    ? Math.max(sideMin, Math.min(sideCol.width ?? 268, sideLimit))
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
  const dockLimit = (sideWidth: number) => Math.max(
    dockMin,
    Math.min(
      dockMax,
      autoOverlayDock
        ? Math.min(Math.round(winWidth * 0.52), winWidth - 72)
        : winWidth - sideWidth - minMainWidth,
    ),
  );
  const dockWidth = dockCol?.width ?? (autoOverlayDock ? 420 : 480);
  const dockWidthAt = (sideWidth: number) => Math.max(dockMin, Math.min(dockWidth, dockLimit(sideWidth)));
  const effectiveDockW = dockCol ? dockWidthAt(layoutSideW) : 0;
  const sideWidth = `var(--shell-side-draft-width, ${effectiveSideW}px)`;

  function startResize(col: ShellColumn, event: ReactPointerEvent<HTMLDivElement>) {
    const commit = col.onResize;
    const cols = colsRef.current;
    const handle: HTMLDivElement = event.currentTarget;
    const panel = handle.parentElement;
    if (!commit || !cols || !panel || event.button !== 0 || !event.isPrimary || cancelResize.current) return;

    event.preventDefault();
    const isSide = col.kind === "side";
    const dock = isSide && dockOpen ? cols.querySelector<HTMLElement>(":scope > .col-dock") : null;
    const startWidth = panel.getBoundingClientRect().width;
    const minWidth = isSide ? sideMin : dockMin;
    const maxWidth = isSide ? sideLimit : dockLimit(layoutSideW);
    const direction = isSide ? 1 : -1;
    const { clientX: startX, pointerId } = event;
    const widthAt = (x: number) =>
      Math.max(minWidth, Math.min(maxWidth, Math.round(startWidth + (x - startX) * direction)));
    let nextWidth = startWidth;
    let frame: number | null = null;
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const setDraft = (width: number) => {
      panel.style.setProperty("--panel-draft-width", `${width}px`);
      if (isSide) {
        cols.style.setProperty("--shell-side-draft-width", `${width}px`);
        dock?.style.setProperty("--panel-draft-width", `${dockWidthAt(width)}px`);
      }
    };
    const cancel = () => {
      listeners.abort();
      if (frame !== null) cancelAnimationFrame(frame);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      panel.style.removeProperty("--panel-draft-width");
      dock?.style.removeProperty("--panel-draft-width");
      cols.style.removeProperty("--shell-side-draft-width");
      delete cols.dataset.resizing;
      cancelResize.current = null;
    };
    cancelResize.current = cancel;
    cols.dataset.resizing = col.kind;
    setDraft(startWidth);
    handle.setPointerCapture(pointerId);
    handle.addEventListener("pointermove", (move) => {
      if (move.pointerId !== pointerId) return;
      const width = widthAt(move.clientX);
      if (width === nextWidth) return;
      nextWidth = width;
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        setDraft(nextWidth);
      });
    }, options);
    handle.addEventListener("pointerup", (up) => {
      if (up.pointerId !== pointerId) return;
      const width = up.clientX === startX ? startWidth : widthAt(up.clientX);
      try {
        if (width !== startWidth) {
          setDraft(width);
          flushSync(() => commit(width));
          panel.getBoundingClientRect();
        }
      } finally {
        cancel();
      }
    }, options);
    handle.addEventListener("lostpointercapture", cancel, options);
    window.addEventListener("blur", cancel, options);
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
      {sideCol?.id !== "sidebar" && (
        <header className="shell-page-title">
          {showPageTitlebarContent && <ShellTitlebar toggle={false} />}
        </header>
      )}
      <div
        ref={colsRef}
        className="cols"
        style={{ ["--workspace-titlebar-width" as string]: sideWidth }}
        onClickCapture={(event) => {
          if (mainOverlay && event.target instanceof Element && event.target.closest("[data-dismiss-main-overlay]"))
            dismissMainOverlay?.();
        }}
      >
        {workspaceSidebar && (
          <div
            className="workspace-titlebar"
            data-floating={!sideOpen}
          >
            <ShellTitlebar />
          </div>
        )}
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
              covered={Boolean(mainOverlay) && col.kind === "main" && col.id !== "workspace-main"}
              onStartResize={startResize}
            />
          );
        })}
        {mainOverlay && (
          <div className="shell-main-overlay" style={{ insetInlineStart: sideOpen ? sideWidth : 0 }}>
            {mainOverlay}
          </div>
        )}
      </div>
      <ShellStatusBar />
      {overlays}
      <ToastStack items={toasts} onDismiss={onDismissToast ?? (() => {})} />
    </div>
  );
}
