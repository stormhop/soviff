import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { Check, ListFilter, X } from "lucide-react";
import { Button } from "../../shared/ui/button";
import {
  Command,
  CommandInput,
  CommandList,
  CommandItem,
  CommandEmpty,
} from "../../shared/ui/command";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "../../shared/ui/popover";
import { useWorkspaceStore } from "../../entities/ui-layout/model/ui-layout-store";
import { useState, useEffect, useMemo, useRef } from "react";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useThreadsStore } from "../../entities/session/model/threads-store";
import { useTabsStore } from "../../entities/workspace-layout/model/tabs-store";
import { useRouterStore } from "../../shared/router/hash-router";
import { commandRegistry, readCommandContext } from "../../shared/commands";
import { sections } from "../../pages/settings/ui/settings-navigation";
import { formatKeys } from "../../app/platform";
import {
  PaletteSurface,
  type PaletteRow,
} from "../command-palette/ui/PaletteSurface";
import { outsideActiveSpace, useActiveSpace } from "../../entities/space/model/spaces";
import { openHistory, usableWorkspace } from "../session-history/history-panel";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../shared/api/client";
import type { AgentSession } from "../session-history/session-library";
import { catalog, activateTarget, sessionTargets } from "./catalog";
import {
  freezeRecent,
  spaceOrder,
  visibleRecent,
  rankTargets,
  type Target,
} from "./ranking";
import { jumpTaskSource, type JumpTask } from "./tasks";
export function initialScope() {
  try {
    const hidden = JSON.parse(
      localStorage.getItem("sidebar.filters") ?? "{}",
    ).hiddenProjects;
    if (hidden?.length)
      return Object.keys(useProjectsStore.getState().byId).filter(
        (id) => !hidden.includes(id),
      );
  } catch {}
  return null;
}
export function JumpPalette({ close }: { close: () => void }) {
  const language = useLanguage();
  const [query, change] = useState(""),
    [scope, setScope] = useState<string[] | null>(initialScope),
    [menu, setMenu] = useState(false);
  const filterTrigger = useRef<HTMLButtonElement>(null);
  const projects = useProjectsStore((s) => s.byId),
    workspaces = useWorkspacesStore((s) => s.byId),
    threads = useThreadsStore((s) => s.threadsById),
    tabs = useTabsStore((s) => s.tabsByWorktree);
  const commands = useMemo(
    () =>
      commandRegistry.getPaletteCommands({
        ...readCommandContext(),
        dialogOpen: false,
      }),
    [language],
  );
  const space = useActiveSpace()?.id;
  const sessions = useQuery({
    queryKey: ["agent-sessions", "", "all", ""],
    queryFn: ({ signal }) => api<AgentSession[]>("sessions/agents", { action: "all" }, signal),
    staleTime: 0,
  });
  const targets = useMemo(() => {
    const all = [...catalog(), ...sessionTargets(sessions.data ?? [])];
    for (const c of commands)
      all.push({
        id: "cmd:" + c.id,
        title: c.title,
        detail: msg("Action"),
        section: "Actions & Settings",
      });
    for (const [, id, title] of sections)
      all.push({
        id: "settings:" + id,
        title: msg(title),
        detail: msg("Settings"),
        section: "Actions & Settings",
      });
    return all;
  }, [language, projects, workspaces, threads, tabs, commands, space, sessions.data]);
  const filtered = useMemo(
    () =>
      targets.filter((t) => !scope || (t.project ? scope.includes(t.project) : t.kind !== "agent-session")),
    [scope, targets],
  );
  const [frozen] = useState(() => freezeRecent(catalog()));
  const byId = useMemo(
    () => new Map(filtered.map((t) => [t.id, t])),
    [filtered],
  );
  const recent = visibleRecent(frozen, byId);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [tasks, setTasks] = useState<JumpTask[]>([]),
    [taskState, setTaskState] = useState("");
  useEffect(() => {
    const source = jumpTaskSource(),
      ctrl = new AbortController();
    setTasks([]);
    setTaskState("");
    if (query.trim() && source) {
      setTaskState(msg("Searching tasks…"));
      source
        .search(query, ctrl.signal, scope ?? [])
        .then((list) => {
          if (!ctrl.signal.aborted) {
            const outside = outsideActiveSpace();
            setTasks([...list].sort((a, b) =>
              spaceOrder({ outside: outside(a.projectId) }, { outside: outside(b.projectId) })));
            setTaskState("");
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted)
            setTaskState(msg("Some task sources could not be searched"));
        });
    }
    return () => ctrl.abort();
  }, [query, scope]);
  const worker = useRef<Worker | null>(null);
  const [response, setResponse] = useState<{
    query: string;
    rows: Target[];
    hits: ReturnType<typeof rankTargets>;
  }>();
  useEffect(() => {
    if (filtered.length < 5000) return;
    const w = new Worker(new URL("./jump.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.current = w;
    w.postMessage({ rows: filtered });
    return () => {
      w.terminate();
      worker.current = null;
    };
  }, [filtered]);
  useEffect(() => {
    const w = worker.current;
    if (w && query) {
      w.onmessage = ({ data }) => {
        if (data.id === query)
          setResponse({ query, rows: filtered, hits: data.hits });
      };
      w.postMessage({ query, id: query });
    }
    return () => {
      if (w) w.onmessage = null;
    };
  }, [filtered, query]);
  const hits = useMemo(
    () =>
      !query
        ? []
        : filtered.length < 5000
          ? rankTargets(filtered, query)
          : response?.query === query && response.rows === filtered
            ? response.hits
            : [],
    [filtered, query, response],
  );
  const searching =
    !!query.trim() &&
    filtered.length >= 5000 &&
    (response?.query !== query || response.rows !== filtered);
  function update(q: string) {
    change(q);
    setLimits({});
  }
  function scopeToggle(id: string) {
    setScope((s) =>
      s?.includes(id)
        ? s.filter((p) => p !== id).length
          ? s.filter((p) => p !== id)
          : null
        : [...(s ?? []), id],
    );
    setMenu(false);
  }
  useEffect(() => {
    function digit(e: Event) {
      const t = recent[(e as CustomEvent<number>).detail - 1];
      if (t) {
        close();
        void activateTarget(t).catch((e) =>
          useWorkspaceStore.getState().setToast(String(e)),
        );
      }
    }
    window.addEventListener("jump-digit", digit);
    return () => window.removeEventListener("jump-digit", digit);
  }, [recent, close]);
  const rows: PaletteRow[] = [];
  function append(label: string, items: Target[], base: number) {
    const limit = limits[label] ?? base;
    items.slice(0, limit).forEach((t, i) => {
      const command = commands.find((c) => "cmd:" + c.id === t.id);
      const age = t.time
        ? Math.max(0, Math.floor((Date.now() - t.time) / 60000))
        : null;
      const keys =
        label === "Recent Chats & Terminals" && i < 6
          ? commandRegistry.get("jump-" + (i + 1))?.shortcut
          : command?.keys;
      rows.push({
        id: label + t.id,
        title: t.title,
        detail: t.detail,
        agent: t.agent,
        heading: i === 0 ? label : undefined,
        ranges: matches.get(t.id)?.ranges,
        detailRanges: matches.get(t.id)?.detailRanges,
        status:
          t.kind === "terminal" || t.kind === "agent-session"
            ? t.status
            : undefined,
        icon:
          t.kind === "terminal"
            ? "terminal"
            : t.kind === "agent-session"
              ? "message"
              : t.kind
                ? "file"
                : t.section === "Workspaces"
                  ? "folder"
                  : t.section === "Projects & Groups"
                    ? "layers"
                    : command?.icon || "keyboard",
        hint: [
          t.space,
          age !== null && t.kind
            ? msg("Last active {{age}}", {
                age:
                  age < 60
                    ? age + msg("m ago")
                    : age < 1440
                      ? Math.floor(age / 60) + msg("h ago")
                      : Math.floor(age / 1440) + msg("d ago"),
              })
            : "",
          keys ? formatKeys(keys) : "",
        ]
          .filter(Boolean)
          .join("  "),
        run: (split) => {
          if (command) return command.run();
          const setting = sections.find(([, id]) => "settings:" + id === t.id);
          if (setting)
            return useRouterStore
              .getState()
              .navigate({ screen: "settings", settingsSection: setting[1] });
          return activateTarget(t, split);
        },
      });
    });
    if (items.length > limit)
      rows.push({
        id: "more:" + label,
        title: msg("See more"),
        detail: msg("{{count}} more", { count: items.length - limit }),
        keep: true,
        run: () => setLimits({ ...limits, [label]: limit + 20 }),
      });
  }
  const matches = new Map(hits.map((h) => [h.id, h]));
  if (!query.trim()) {
    append("Recent Chats & Terminals", recent, 6);
    append(
      "Agent Sessions",
      filtered
        .filter((t) => t.section === "Agent Sessions")
        .sort((a, b) => spaceOrder(a, b) || (b.time ?? 0) - (a.time ?? 0)),
      4,
    );
    append(
      "Recent Workspaces",
      filtered
        .filter((t) => t.section === "Workspaces")
        .sort((a, b) => spaceOrder(a, b) || (b.time ?? 0) - (a.time ?? 0)),
      5,
    );
    append(
      "Projects & Groups",
      filtered.filter((t) => t.section === "Projects & Groups"),
      5,
    );
    append(
      "Open Tabs",
      filtered
        .filter((t) => t.section === "Open Tabs")
        .sort((a, b) => spaceOrder(a, b) || Number(b.current) - Number(a.current)),
      6,
    );
    append(
      "Actions & Settings",
      filtered.filter((t) => t.section === "Actions & Settings"),
      6,
    );
  } else {
    const ranked = hits.map((h) => byId.get(h.id)!);
    for (const section of new Set(ranked.map((t) => t.section)))
      append(
        section,
        ranked.filter((t) => t.section === section),
        6,
      );
    tasks.forEach((t, i) =>
      rows.push({
        ...t,
        id: "task:" + t.id,
        heading: i === 0 ? "Tasks" : undefined,
        run: t.open,
      }),
    );
    if (!searching && Object.values(workspaces).some(usableWorkspace))
      rows.push({
        id: "history",
        title: msg("Search all chats for “{{query}}”", { query: query.trim() }),
        detail: msg("Chat history"),
        icon: "message",
        run: () => openHistory({ projectId: scope?.length === 1 ? scope[0] : undefined, query: query.trim() }),
      });
  }
  return (
    <PaletteSurface
      kind="jump"
      title={msg("Jump to...")}
      query={query}
      change={update}
      rows={rows}
      close={close}
      message={
        taskState ||
        (searching
          ? msg("Searching…")
          : !rows.length
            ? msg("No matching results")
            : "")
      }
      onTab={() => setMenu(true)}
      extra={
        <div className="palette-filters">
          <Popover open={menu} onOpenChange={setMenu}>
            <PopoverTrigger asChild>
              <Button
                ref={filterTrigger}
                type="button"
                variant={scope?.length ? "secondary" : "outline"}
                size="xs"
                aria-label={msg("Filter results")}
                className="rounded-full"
              >
                <ListFilter className="size-3.5" />
                {msg("Filter")}
                {scope?.length ? " " + scope.length : ""}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              portalContainer={filterTrigger.current?.closest<HTMLElement>(
                '[data-slot="command-dialog-content"]',
              )}
              align="start"
              sideOffset={6}
              className="popover-wheel-scroll w-[290px] p-0"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                filterTrigger.current
                  ?.closest('[data-slot="command-dialog-content"]')
                  ?.querySelector<HTMLInputElement>("[cmdk-input]")
                  ?.focus();
              }}
            >
              <Command className="bg-transparent">
                <CommandInput
                  placeholder={msg("Filter projects…")}
                  aria-label={msg("Filter projects")}
                />
                <CommandList className="scrollbar-sleek max-h-[280px] py-1">
                  <CommandEmpty>{msg("No matching projects")}</CommandEmpty>
                  {Object.values(projects)
                    .filter((project) => !project.hiddenAt)
                    .map((project) => (
                      <CommandItem
                        key={project.id}
                        value={project.id + " " + project.displayName}
                        className="mx-0.5 gap-2.5 rounded-md px-2 py-2 text-ui"
                        onSelect={() => scopeToggle(project.id)}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {project.displayName}
                        </span>
                        {scope?.includes(project.id) && <Check size={14} />}
                      </CommandItem>
                    ))}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
          {scope?.length ? (
            <div className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
              <ListFilter className="size-3 shrink-0" />
              <div className="scrollbar-none flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden">
                {scope.map((id) => (
                  <button
                    key={id}
                    className="group flex h-6 max-w-[140px] shrink-0 items-center gap-1 rounded-sm px-1.5 hover:text-foreground"
                    onClick={() => scopeToggle(id)}
                    aria-label={
                      msg("Remove filter ") + projects[id]?.displayName
                    }
                  >
                    <span className="truncate">
                      {projects[id]?.displayName}
                    </span>
                    <X className="size-2.5 opacity-0 group-hover:opacity-70 group-focus-visible:opacity-70" />
                  </button>
                ))}
              </div>
              <button
                className="mr-4 rounded-md px-1.5 py-0.5 hover:bg-accent"
                onClick={() => setScope(null)}
              >
                {msg("Clear all")}
              </button>
            </div>
          ) : undefined}
        </div>
      }
    />
  );
}
