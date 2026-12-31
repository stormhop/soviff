import { useTask } from "../../entities/work-task/model/work-tasks";
import { msg } from "../../shared/i18n/use-translate";
import { useHostedConnection } from "../../pages/tasks/HostedReviews";
import { Hint } from "../../shared/ui/Hint";
import { Activity, lazy, Suspense, useContext, useEffect, useMemo, useState } from "react";
import { Check, Folder, GitBranch, History } from "lucide-react";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useGitStateQuery } from "../../shared/api/query-client";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../shared/ui/context-menu";
import { DockActions, DockBeside } from "../app-shell/ui/ShellChrome";
import { WorktreeBar } from "../work-task/WorktreeBar";
import { Explorer } from "./Explorer";
import { SourceControl } from "./SourceControl";
import { SkeletonRows } from "../../shared/ui/skeleton";
import "./sidebar.css";

const SessionHistory = lazy(() => import("../session-history/SessionHistory").then((m) => ({ default: m.SessionHistory })));

const panels = ["Explorer", "Source Control", "History"] as const;
type Panel = (typeof panels)[number];
const icons = { Explorer: Folder, "Source Control": GitBranch, History };
const panelTitle = (panel: Panel) => panel === "Explorer" ? msg("Files")
  : panel === "Source Control" ? msg("Git") : msg("History");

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
}: {
  ws: string;
  repo: string;
  base: string;
}) {
  const beside = useContext(DockBeside);
  const [position, setPosition] = useState<"top" | "side">(() => read("soviff.right.position", "top"));
  const [target, setTarget] = useState<Panel>();
  const [chosen, setChosen] = useState<Panel>(() => {
    const saved = read<Panel>("soviff.right.panel", read("soviff.right.panel." + ws, "Explorer"));
    return panels.includes(saved) ? saved : "Explorer";
  });
  const [order, reorder] = useState<Panel[]>(() => {
    const saved = read<Panel[]>("soviff.right.order", [...panels]);
    const valid = Array.isArray(saved) ? saved.filter((p) => panels.includes(p)) : [];
    return [...new Set([...valid, ...panels])];
  });
  const workspace = useWorkspacesStore((state) => state.byId[ws]);
  const gitWorkspace = !!workspace && workspace.kind !== "folder";
  const creating = workspace?.setupState === "creating" && !workspace.head;
  const creationError = workspace?.setupState === "failed" && !workspace.head ? workspace.setupError : "";
  const gitState = useGitStateQuery(repo, gitWorkspace && !workspace.pathUnavailable && !creating && !creationError);
  const visible = gitWorkspace ? order : order.filter((p) => p !== "Source Control");
  const panel = visible.includes(chosen) ? chosen : "Explorer";
  const inTask = !!useTask(ws);
  const connection = useHostedConnection(workspace?.pathUnavailable ? "" : ws);
  const [reveal, setReveal] = useState<{ path: string }>();
  function choose(p: Panel) {
    setChosen(p);
    store("soviff.right.panel", p);
  }
  useEffect(() => {
    const handle = (e: Event) => {
      const p = (e as CustomEvent<Panel>).detail;
      if (panels.includes(p)) choose(p);
    };
    window.addEventListener("workspace-right-panel", handle);
    return () => window.removeEventListener("workspace-right-panel", handle);
  }, []);
  const vertical = position === "side";
  const changedPaths = useMemo(() => new Set([
    ...(gitState.data?.staged ?? []).map((file) => file.path),
    ...(gitState.data?.unstaged ?? []).map((file) => file.path),
  ]), [gitState.data]);
  const changedCount = changedPaths.size + (gitState.data?.hiddenFiles ?? 0);
  const move = (from: Panel, to?: Panel) => {
    if (!to || from === to || !order.includes(from)) return;
    const next = [...order];
    next.splice(order.indexOf(from), 1);
    next.splice(order.indexOf(to), 0, from);
    reorder(next);
    store("soviff.right.order", next);
  };
  const navBar = (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <nav
          className={vertical ? "rs-bar rs-bar-side" : "rs-bar"}
          data-top={(beside && !vertical) || undefined}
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
              <Hint key={p} label={p === "Source Control" && changedCount > 0 ? panelTitle(p) + " · " + changedCount : panelTitle(p)}>
                <button
                  data-panel={p}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("application/x-panel", p)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    move(e.dataTransfer.getData("application/x-panel") as Panel, p);
                  }}
                  aria-label={panelTitle(p)}
                  aria-current={p === panel ? "page" : undefined}
                  aria-pressed={p === panel}
                  onClick={() => choose(p)}
                >
                  <Icon />
                </button>
              </Hint>
            );
          })}
          {!vertical && <DockActions />}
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
            store("soviff.right.order", panels);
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
              store("soviff.right.position", value);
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
        <div className="rs-side-title" data-top={beside || undefined}>
          <span>{panelTitle(panel)}</span>
          <DockActions />
        </div>
      )}
      {workspace && <WorktreeBar workspace={workspace} />}
      <div className="rs-panels">
        {ws && panel === "History" ? (
          <Suspense fallback={<SkeletonRows rows={9} icon detail trailing className="px-3" />}>
            <SessionHistory ws={ws} />
          </Suspense>
        ) : !ws ? (
          <p>{msg("Select a workspace to view ")}{panelTitle(panel).toLowerCase()}.</p>
        ) : workspace?.pathUnavailable ? (
          <p role="status">{msg("Folder unavailable")}</p>
        ) : creating ? (
          <p role="status">{msg("Creating workspace…")}</p>
        ) : creationError ? (
          <p role="alert">{creationError}</p>
        ) : (
          <>
            <Activity mode={panel === "Explorer" ? "visible" : "hidden"}>
              <div className="rs-files">
                <Explorer ws={ws} repo={repo} reveal={reveal} gitWorkspace={gitWorkspace} />
              </div>
            </Activity>
            {gitWorkspace && <Activity mode={panel === "Source Control" ? "visible" : "hidden"}>
              <div className="rs-git">
                <SourceControl
                  key={ws}
                  createReview={inTask ? undefined : connection?.create}
                  createLabel={connection?.createLabel}
                  ws={ws}
                  repo={repo}
                  base={base}
                  onReveal={(path) => {
                    setReveal({ path });
                    choose("Explorer");
                  }}
                />
              </div>
            </Activity>}
          </>
        )}
      </div>
      {vertical && navBar}
    </aside>
  );
}
