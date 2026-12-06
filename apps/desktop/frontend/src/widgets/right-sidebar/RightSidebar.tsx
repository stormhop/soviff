import { msg } from "../../shared/i18n/use-translate";
import { AgentSessionHistoryIcon } from "./AgentSessionHistoryIcon";
import { useHostedConnection } from "../../pages/tasks/HostedReviews";
import { DockToggle } from "../app-shell/ui/ShellChrome";
import { Hint } from "../../shared/ui/Hint";
import { useEffect, useRef, useState } from "react";
import { Check, Files, GitBranch, ListChecks, MoreHorizontal } from "lucide-react";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useGitStateQuery } from "../../shared/api/query-client";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../../shared/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../shared/ui/context-menu";
import { Checks, type ChecksProps } from "./Checks";
import { Explorer } from "./Explorer";
import { SourceControl } from "./SourceControl";
import { Sessions } from "./Sessions";
import "./sidebar.css";

const panels = ["Explorer", "Sessions", "Source Control", "Checks"] as const;
type Panel = (typeof panels)[number];
const icons = {
  Explorer: Files,
  Sessions: AgentSessionHistoryIcon,
  "Source Control": GitBranch,
  Checks: ListChecks,
};
const titles: Record<Panel, string> = {
  Explorer: "Explorer",
  "Source Control": "Source Control",
  Checks: "Checks",
  Sessions: "Agents",
};

function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function RightSidebar({
  ws,
  repo,
  base,
  connection,
}: {
  ws: string;
  repo: string;
  base: string;
  connection?: ChecksProps["connection"];
}) {
  const workspaceBoardOpen = useWorkspaceStore((s) => s.workspaceBoardOpen);
  const nav = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(350);
  const [position, setPosition] = useState<"top" | "side">(() => read("hunklo.right.position", "top"));
  const [target, setTarget] = useState<Panel>();
  useEffect(() => {
    const el = nav.current;
    if (!el) return;
    const obs = new ResizeObserver(() => setWidth(el.clientWidth));
    obs.observe(el);
    return () => obs.disconnect();
  }, [position]);
  const [preferredPanel, select] = useState<Panel>(() => {
    const saved = read<Panel>("hunklo.right.panel", read("hunklo.right.panel." + ws, "Explorer"));
    return panels.includes(saved) ? saved : "Explorer";
  });
  const [order, reorder] = useState<Panel[]>(() => {
    const saved = read<Panel[]>("hunklo.right.order", [...panels]);
    const valid = Array.isArray(saved) ? saved.filter((p) => panels.includes(p)) : [];
    return [...new Set([...valid, ...panels])];
  });
  const workspace = useWorkspacesStore((state) => state.byId[ws]);
  const project = useProjectsStore((state) => (workspace ? state.byId[workspace.projectId] : undefined));
  const gitWorkspace = workspace?.kind !== "folder";
  const gitState = useGitStateQuery(repo, gitWorkspace);
  const currentBranch = gitState.data?.branch || workspace?.branch || "";
  const baseRef = base || workspace?.comparisonBaseRef || project?.worktreeBaseRef || project?.comparisonBaseRef || "";
  const defaultBranch = baseRef.replace(/^origin\//, "");
  const onDefaultBranch = Boolean(
    currentBranch &&
      (defaultBranch
        ? currentBranch === defaultBranch
        : workspace?.isMain &&
          (currentBranch === "main" ||
            currentBranch === "master" ||
            (gitState.data?.upstreamBranch && currentBranch === gitState.data.upstreamBranch))),
  );
  const availableOrder = gitWorkspace ? order : order.filter((p) => p === "Explorer" || p === "Sessions");
  const panel = availableOrder.includes(preferredPanel) ? preferredPanel : "Explorer";
  const hosted = useHostedConnection(ws, gitWorkspace && panel === "Checks");
  connection ??= hosted;
  const creating = workspace?.setupState === "creating" && !workspace.head;
  const creationError = workspace?.setupState === "failed" && !workspace.head ? workspace.setupError : "";
  const [revealPath, setRevealPath] = useState("");
  function choose(p: Panel, path = "") {
    useWorkspaceStore.getState().setWorkspaceBoardOpen(false);
    setRevealPath(path);
    store("hunklo.right.panel", p);
    select(p);
  }
  useEffect(() => {
    const handle = (e: Event) => {
      const p = (e as CustomEvent<Panel>).detail;
      if (panels.includes(p)) choose(p);
    };
    window.addEventListener("workspace-right-panel", handle);
    return () => window.removeEventListener("workspace-right-panel", handle);
  }, [ws]);
  const checks = connection?.review?.checks ?? [];
  const checkStatus = checks.some((c) => c.status === "failed")
    ? "failed"
    : checks.some((c) => c.status === "pending")
      ? "pending"
      : checks.length
        ? "passed"
        : undefined;
  const vertical = position === "side";
  const available = width - 48;
  const capacity =
    vertical || availableOrder.length * 36 <= available
      ? availableOrder.length
      : Math.max(1, Math.floor((available - 32) / 36));
  const shown = new Set([panel, ...availableOrder.filter((p) => p !== panel).slice(0, capacity - 1)]);
  const visible = availableOrder.filter((p) => shown.has(p));
  const overflow = availableOrder.filter((p) => !shown.has(p));
  const move = (from: Panel, to?: Panel) => {
    if (!to || from === to || !order.includes(from)) return;
    const next = [...order];
    next.splice(order.indexOf(from), 1);
    next.splice(order.indexOf(to), 0, from);
    reorder(next);
    store("hunklo.right.order", next);
  };
  const navBar = (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <nav
          ref={nav}
          className={vertical ? "rs-bar rs-bar-side" : "rs-bar"}
          aria-label={msg("Workspace panels")}
          onContextMenu={(event) =>
            setTarget(
              (event.target as Element).closest<HTMLElement>("[data-panel]")?.dataset.panel as
                Panel | undefined,
            )
          }
        >
          {visible.map((p) => {
            const Icon = icons[p];
            return (
              <Hint key={p} label={msg(titles[p])}>
                <button
                  data-panel={p}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("application/x-panel", p)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    move(e.dataTransfer.getData("application/x-panel") as Panel, p);
                  }}
                  aria-label={msg(p)}
                  aria-current={p === panel ? "page" : undefined}
                  aria-pressed={p === panel}
                  onClick={() => choose(p)}
                >
                  <Icon />
                  {p === "Checks" && checkStatus && (
                    <span
                      className="rs-check-dot"
                      data-status={checkStatus}
                      aria-label={checkStatus + msg(" checks")}
                    />
                  )}
                </button>
              </Hint>
            );
          })}
          {overflow.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button aria-label={msg("More panels")}>
                  <MoreHorizontal />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {overflow.map((p) => (
                  <DropdownMenuItem key={p} onSelect={() => choose(p)}>
                    {msg(titles[p])}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {!vertical && <DockToggle />}
        </nav>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {target && (() => {
          const idx = visible.indexOf(target);
          return (
            <>
              <ContextMenuItem
                disabled={idx <= 0}
                onSelect={() => move(target, visible[idx - 1])}
              >
                {vertical ? msg("Move up") : msg("Move left")}
              </ContextMenuItem>
              <ContextMenuItem
                disabled={idx < 0 || idx >= visible.length - 1}
                onSelect={() => move(target, visible[idx + 1])}
              >
                {vertical ? msg("Move down") : msg("Move right")}
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          );
        })()}
        <ContextMenuItem
          onSelect={() => {
            reorder([...panels]);
            store("hunklo.right.order", panels);
          }}
        >
          {msg("Reset tab order")}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuLabel>{msg("Activity Bar Position")}</ContextMenuLabel>
        {(["top", "side"] as const).map((value) => (
          <ContextMenuItem
            key={value}
            role="menuitemradio"
            aria-checked={position === value}
            onSelect={() => {
              setPosition(value);
              store("hunklo.right.position", value);
            }}
          >
            {position === value ? <Check /> : <span className="size-4" />}
            {value === "top" ? msg("Top") : msg("Side")}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
  return (
    <aside className="right-sidebar" data-position={position} aria-label={msg("Right sidebar")}>
      {!vertical && navBar}
      {vertical && (
        <div className="rs-side-title" data-dismiss-main-overlay="">
          <span>{msg(titles[panel])}</span>
          <DockToggle />
        </div>
      )}
      <div className="contents" inert={workspaceBoardOpen || undefined}>
        {!ws ? (
          <p>{msg("Select a workspace to view ")}{msg(titles[panel]).toLowerCase()}.</p>
        ) : panel !== "Sessions" && creating ? (
          <p role="status">{msg("Creating workspace…")}</p>
        ) : panel !== "Sessions" && creationError ? (
          <p role="alert">{creationError}</p>
        ) : panel === "Explorer" ? (
          <Explorer ws={ws} repo={repo} revealPath={revealPath} gitWorkspace={gitWorkspace} />
        ) : panel === "Source Control" ? (
          <SourceControl
            createReview={connection?.create}
            createLabel={connection?.createLabel}
            ws={ws}
            repo={repo}
            base={base}
            onReveal={(path) => choose("Explorer", path)}
          />
        ) : panel === "Checks" ? (
          <Checks workspaceId={ws} connection={connection} onDefaultBranch={onDefaultBranch} />
        ) : (
          <Sessions ws={ws} />
        )}
      </div>
      {vertical && navBar}
    </aside>
  );
}
