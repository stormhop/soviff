import { ShellHistory } from "../../../shared/ui/shell-history";
import { PaneErrorBoundary } from "../../../shared/ui/pane-error-boundary";
import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import type { Workspace } from "../../../entities/workspace/model/generated-workspace";
import { StatusWorkspace } from "../../status-bar/workspace";
import { useAppUpdateStore } from "../../../features/app-update/update-store";
import { WindowButtons } from "./WindowButtons";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { nativeWindow, osPlatform } from "../../../app/platform";
import { MenuBoundary } from "../../../shared/ui/menu-surface";
import { DockBeside, ShellResources } from "./ShellChrome";
import { isPageScreen, underlyingRoute, useRouterStore } from "../../../shared/router/hash-router";
import { useWorkspaceStore } from "../../../entities/ui-layout/model/ui-layout-store";
import { beginResizeHold, endResizeHold } from "../../../shared/lib/resize-hold";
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
  sheet?: boolean;
  body: ReactNode;
};

type AppShellProps = {
  columns: ShellColumn[];
  workspace?: Workspace;
  frame?: "csd" | "system";
  codeFontSize?: number;
  toasts?: ToastItem[];
  onDismissToast?: (id: string) => void;
  overlays?: ReactNode;
};

function ShellColumnView({
  col,
  colW,
  isOverlay,
  header,
  onStartResize,
}: {
  col: ShellColumn;
  colW?: number;
  isOverlay: boolean;
  header?: ReactNode;
  onStartResize: (col: ShellColumn, event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  if (col.open === false && col.id !== "sidebar") {
    return null;
  }

  const cls = [
    "col",
    `col-${col.kind}`,
    isOverlay ? "overlay" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const width = colW;

  return (
    <section
      className={cls}
      data-folded={col.open === false || undefined}
      data-sheet={col.sheet || undefined}
      style={{ width }}
    >
      {header}
      <PaneErrorBoundary>{col.body}</PaneErrorBoundary>
      {col.onResize && col.open !== false && (
        <div
          className="resizer"
          onPointerDown={(event) => onStartResize(col, event)}
        />
      )}
    </section>
  );
}

function subscribeWindowSize(notify: () => void) {
  window.addEventListener("resize", notify);
  return () => window.removeEventListener("resize", notify);
}

export function AppShell({
  columns,
  workspace,
  frame = "csd",
  codeFontSize = 14,
  toasts = [],
  onDismissToast,
  overlays,
}: AppShellProps) {
  const [cols, setCols] = useState<HTMLDivElement | null>(null);
  const customFrame = useAppUpdateStore((s) => osPlatform === "win" && s.appInfo?.customFrame);
  const cancelResize = useRef<(() => void) | null>(null);
  const winWidth = useSyncExternalStore(subscribeWindowSize, () => window.innerWidth);
  const [sheetGap] = useState(() =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--sheet-gap")),
  );

  const sideCol = columns.find((c) => c.kind === "side");
  const dockCol = columns.find((c) => c.kind === "dock");
  const sideOpen = Boolean(sideCol && sideCol.open !== false);
  const workspaceSidebar = sideCol?.id === "sidebar";
  const dockOpen = Boolean(dockCol && dockCol.open !== false);

  const mainCol = columns.find((col) => col.kind === "main");
  const workspaceMain = workspaceSidebar && mainCol?.id === "workspace-main";
  const loaded = useWorkspaceStore((s) => !s.initializing);
  const workspaceOpen = useRouterStore((s) => underlyingRoute(s).screen === "workspaces");
  const headerTabs = workspaceMain && workspaceOpen && loaded && !!workspace;
  const shellHeader = workspaceSidebar && !headerTabs && (workspaceMain || mainCol?.id === "welcome");
  useLayoutEffect(() => () => cancelResize.current?.(), [
    sideCol?.id, dockCol?.id, mainCol?.id, sideOpen, dockOpen, winWidth,
  ]);

  const frameDock = dockOpen && !dockCol?.sheet;
  const mainMin = mainCol?.minWidth ?? 420;
  const mainReserve = frameDock ? Math.min(mainMin, Math.max(320, Math.floor(winWidth / 3))) : mainMin;
  const dockMin = (dockCol?.minWidth ?? 280) + (customFrame ? 110 : 0);
  const dockMax = dockCol?.maxWidth ?? 640;
  const sideBudget = winWidth - mainReserve - (frameDock ? dockMin : sheetGap);
  const sideMin = sideCol?.minWidth ?? 220;
  const sideMax = sideCol?.maxWidth ?? 380;
  const sideLimit = Math.max(sideMin, Math.min(sideMax, sideBudget));
  const effectiveSideW = sideCol
    ? Math.max(sideMin, Math.min(sideCol.width ?? 268, sideLimit))
    : 0;
  const layoutSideW = sideOpen ? effectiveSideW : 0;

  const outerGap = sideOpen ? 0 : sheetGap;
  const dockGaps = dockCol?.sheet ? 2 * sheetGap : 0;
  const dockBudget = winWidth - mainReserve - outerGap - dockGaps;
  const dockOverlay = Boolean(dockCol?.sheet && dockBudget - layoutSideW < dockMin);
  const dockLimit = (sideWidth: number) => Math.max(
    dockMin,
    Math.min(
      dockMax,
      dockOverlay
        ? Math.min(Math.round(winWidth * 0.52), winWidth - 72)
        : dockBudget - sideWidth,
    ),
  );
  const dockWidth = dockCol?.width ?? (dockOverlay ? 420 : 480);
  const dockWidthAt = (sideWidth: number) => Math.max(dockMin, Math.min(dockWidth, dockLimit(sideWidth)));
  const effectiveDockW = dockCol ? dockWidthAt(layoutSideW) : 0;
  const sideWidth = `var(--shell-side-draft-width, ${layoutSideW}px)`;

  function startResize(col: ShellColumn, event: ReactPointerEvent<HTMLDivElement>) {
    const commit = col.onResize;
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
    const panelWidth = panel.style.width;
    const initialDockWidth = dock?.style.width;
    const setDraft = (width: number) => {
      panel.style.width = `${width}px`;
      if (isSide) {
        cols.style.setProperty("--shell-side-draft-width", `${width}px`);
        if (dock) dock.style.width = `${dockWidthAt(width)}px`;
      }
    };
    const stop = () => {
      listeners.abort();
      if (frame !== null) cancelAnimationFrame(frame);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      panel.style.width = panelWidth;
      if (dock) dock.style.width = initialDockWidth ?? "";
      cols.style.removeProperty("--shell-side-draft-width");
      delete cols.dataset.resizing;
      cancelResize.current = null;
    };
    const cancel = () => {
      stop();
      endResizeHold();
    };
    cancelResize.current = cancel;
    beginResizeHold();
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
      stop();
      if (width !== startWidth) flushSync(() => commit(width));
      endResizeHold();
    }, options);
    handle.addEventListener("lostpointercapture", cancel, options);
    window.addEventListener("blur", cancel, options);
  }

  return (
    <MenuBoundary value={cols}>
      <div
        className="hk-window"
        data-os={osPlatform}
        data-native={String(nativeWindow)}
        data-frame={osPlatform === "win" ? (customFrame ? "csd" : "system") : frame}
        style={{ ["--code-fs" as string]: `${codeFontSize}px` }}
      >
        {customFrame && <WindowButtons />}
        {!workspaceSidebar && <div className="shell-page-title" />}
        <div
          ref={setCols}
          className="cols"
          data-workspace-main={workspaceMain || undefined}
          data-page={(mainCol && isPageScreen(mainCol.id)) || undefined}
          data-header-tabs={headerTabs || undefined}
          data-frame-dock={frameDock || undefined}
          style={{
            ["--section-inset" as string]: workspaceSidebar && !sideOpen ? "var(--titlebar-collapsed-width)" : "0px",
            ["--workspace-titlebar-width" as string]: sideOpen
              ? sideWidth
              : "calc(var(--sheet-gap) + var(--titlebar-collapsed-width))",
          }}
        >
          <DockBeside value={frameDock}>
          {columns.map((col) => {
            const isOverlay =
              col.kind === "dock" && dockOverlay;
            const colW =
              col.kind === "side"
                ? layoutSideW
                : col.kind === "dock"
                  ? effectiveDockW
                  : undefined;
            return (
              <ShellColumnView
                key={col.id}
                col={col}
                colW={colW}
                isOverlay={isOverlay}
                header={shellHeader && col.kind === "main" && (
                  <header className="shell-header">
                    <ShellHistory />
                    {workspaceMain && <WorkspaceHeader key={workspace?.id} workspace={workspace} />}
                  </header>
                )}
                onStartResize={startResize}
              />
            );
          })}
          </DockBeside>
        </div>
        {workspaceSidebar && (
          <StatusWorkspace value={workspace?.id ?? ""}>
            <ShellResources />
          </StatusWorkspace>
        )}
        {overlays}
        <ToastStack items={toasts} onDismiss={onDismissToast ?? (() => {})} />
      </div>
    </MenuBoundary>
  );
}
