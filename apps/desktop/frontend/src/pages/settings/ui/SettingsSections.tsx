import { msg } from "../../../shared/i18n/use-translate";
import { UsageStatsPane } from "./stats/UsageStatsPane";
import { useEffect, useId, useRef, useState } from "react";
import type { ComponentProps } from "react";
import { AgentConnections } from "./AgentConnections";
import { MCPServers, Permissions } from "./PolicyEditors";
import { useRouterStore } from "../../../shared/router/hash-router";
import {
  ArrowLeft,
  X,
  BarChart3,
  Bell,
  Blocks,
  Bot,
  Brush,
  CalendarClock,
  FlaskConical,
  FolderGit2,
  GitBranch,
  Globe,
  History,
  Keyboard,
  ListChecks,
  Lock,
  MessageSquare,
  Network,
  Palette,
  Play,
  Plug,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  SquareTerminal,
  TextCursorInput,
  UserCog,
  Wrench,
} from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  formatShortcut,
  getCommandShortcut,
  readCommandContext,
  registerFocusHandler,
} from "../../../shared/commands";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import type { ShellColumn } from "../../../widgets/app-shell/ui/AppShell";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import {
  sections,
  sectionDescriptions,
  searchSettings,
  rankSettingsResults,
  rowId,
  projectRows,
  type Section,
  type SettingsTab,
} from "./settings-navigation";
import { descriptions } from "./SettingRow";
import { ProjectSettings } from "./ProjectSettings";
import { GlobalSections } from "./GlobalSections";
import "./settings.css";

const sectionIcons = {
  agents: Bot,
  "mcp-servers": Plug,
  accounts: UserCog,
  orchestration: Network,
  onboarding: ListChecks,
  general: SlidersHorizontal,
  "workspace-cleanup": Brush,
  integrations: Blocks,
  automations: CalendarClock,
  "session-history": History,
  git: GitBranch,
  "task-sources": ListChecks,
  terminal: SquareTerminal,
  "quick-commands": Play,
  browser: Globe,
  appearance: Palette,
  "chat-ui": MessageSquare,
  input: TextCursorInput,
  notifications: Bell,
  shortcuts: Keyboard,
  stats: BarChart3,
  "developer-permissions": ShieldCheck,
  privacy: Lock,
  advanced: Wrench,
  "dev-tools": Wrench,
  experimental: FlaskConical,
};

function MatchLabel({ name, query }: { name: string; query: string }) {
  const term = query.trim().toLowerCase();
  const start = name.toLowerCase().indexOf(term);
  if (start < 0 || !term) return name;
  return (
    <>
      {name.slice(0, start)}
      <mark className="bg-transparent font-semibold text-foreground">
        {name.slice(start, start + term.length)}
      </mark>
      {name.slice(start + term.length)}
    </>
  );
}

type SettingsProps = ComponentProps<typeof AgentConnections> & {
  active: boolean;
  initialTab: SettingsTab;
  onBack: () => void;
};
export function useSettingsColumns(props: SettingsProps): ShellColumn[] {
  const projects = useProjectsStore((state) => state.byId);
  const ids = useProjectsStore((state) => state.ids);
  const currentProjectId = ids.find((id) => projects[id].path === props.repo);
  const legacy: Partial<Record<SettingsTab, SettingsTab>> = {
    providers: "agents",
    harness: "agents",
    keyboard: "shortcuts",
    permissions: "developer-permissions",
    instructions: currentProjectId ? `repo-${currentProjectId}` : "mcp-servers",
  };
  const route = useRouterStore((state) => state.route);
  const routeTarget = route.screen === "settings" ? route.target : undefined;
  const target =
    routeTarget === "delete-agent-history-with-workspace"
      ? "delete-chats-with-deleted-workspaces"
      : routeTarget;
  const requestedTab = legacy[props.initialTab] || props.initialTab;
  const inputSettings = sections.find(([, id]) => id === "input");
  let tab = requestedTab;
  if (
    target &&
    (tab === "general" || tab === "appearance") &&
    inputSettings?.[3].split("|").some((name) => rowId(name) === target)
  )
    tab = "input";
  if (tab === "agents" && target === "agent-session-search")
    tab = "session-history";
  if (tab === "agents" && target === "generated-chat-titles") tab = "chat-ui";
  if (tab === "agents" && target === "share-codex-history-across-accounts")
    tab = "accounts";
  if (tab === "agents" && routeTarget === "delete-agent-history-with-workspace")
    tab = "workspace-cleanup";
  if (tab === "terminal" && target === "ask-before-closing-running-terminals")
    tab = "general";
  const project = tab.startsWith("repo-") ? projects[tab.slice(5)] : undefined;
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const searchId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const previousTarget = useRef<string | undefined>(undefined);
  const shortcutOverrides = useSettingsStore(
    (s) => s.settings.shortcutOverrides,
  );
  const searchShortcut =
    "search-settings" in shortcutOverrides
      ? shortcutOverrides["search-settings"][0]
      : getCommandShortcut("search-settings");
  const onboarding = useSettingsStore((s) => s.settings.onboarding);
  const completedSteps =
    (onboarding?.completed.filter((step) => step >= 0 && step < 4).length ??
      0) + Number(ids.length > 0);
  const showChecklist = completedSteps < 5 || tab === "onboarding";
  const agentRows = props.providers.flatMap((p) => [
    "Enable " + p.name,
    p.name + " permissions",
    ...(p.ready ? [p.name + " arguments"] : []),
    p.name + " command",
  ]);
  const items: Section[] = [
    ...sections.map((entry): Section =>
      entry[1] === "agents"
        ? [entry[0], entry[1], entry[2], [entry[3], ...agentRows].join("|")]
        : entry,
    ),
    ...ids.map((id): Section => [
      "Projects",
      `repo-${id}`,
      projects[id].displayName,
      projectRows,
    ]),
  ];
  const nav = searchSettings(items, "");
  const isSearching = query.trim() !== "";
  const matches = isSearching
    ? rankSettingsResults(items, query, descriptions)
    : [];
  const results = matches.slice(0, 40);
  const activeResult = results[selected];
  const optionId = (index: number) => searchId + "-" + index;
  function changeQuery(value: string) {
    setQuery(value);
    setSelected(0);
  }
  const section = items.find((item) => item[1] === tab);
  function open(id: SettingsTab, target?: string) {
    useRouterStore
      .getState()
      .navigate({ screen: "settings", settingsSection: id, target });
  }
  useEffect(() => {
    if (!props.active || !target) return;
    const root = content.current;
    if (!root) return;
    let frame = 0;
    const reveal = () => {
      const element = document.getElementById(
        tab === "session-history" && target === "agent-session-search"
          ? "rebuild-search-index"
          : target,
      );
      if (!element || !root.contains(element)) return;
      const details = element.closest("details");
      if (details) details.open = true;
      frame = requestAnimationFrame(() =>
        element.scrollIntoView({ block: "center" }),
      );
      observer.disconnect();
    };
    const observer = new MutationObserver(reveal);
    observer.observe(root, { childList: true, subtree: true });
    reveal();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [props.active, target, tab, project?.id]);
  useEffect(() => {
    if (!props.active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        readCommandContext().dialogOpen
      )
        return;
      if (
        e.target !== searchInput.current &&
        e.target instanceof HTMLElement &&
        e.target.closest("input, textarea, select, [contenteditable=true]")
      )
        return;
      props.onBack();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.active, props.onBack]);

  useEffect(() => {
    if (!props.active) return;
    return registerFocusHandler("settings-search", () => {
      searchInput.current?.focus();
      searchInput.current?.select();
    });
  }, [props.active]);

  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!props.active) {
      changeQuery("");
      previousTarget.current = undefined;
      return;
    }
    if (isSearching) return;
    const frame = requestAnimationFrame(() => {
      const nav = navRef.current;
      const active = nav?.querySelector("[aria-current=page]");
      if (!nav || !active) return;
      const bounds = nav.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      if (item.top < bounds.top || item.bottom > bounds.bottom)
        active.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [props.active, tab, isSearching, ids.length]);

  useEffect(() => {
    if (!props.active) return;
    if (!target && previousTarget.current)
      content.current?.parentElement?.scrollTo(0, 0);
    previousTarget.current = target;
  }, [props.active, target]);

  function renderIcon(id: SettingsTab, className = "size-4 shrink-0") {
    const repo = id.startsWith("repo-") ? projects[id.slice(5)] : undefined;
    if (repo)
      return (
        <span aria-hidden="true" className="contents">
          <ProjectBadge project={repo} />
        </span>
      );
    const Icon = sectionIcons[id as keyof typeof sectionIcons] ?? FolderGit2;
    return <Icon className={className} />;
  }

  const navCol: ShellColumn = {
    id: "settings-nav",
    kind: "side",
    width: 280,
    toolbar: null,
    body: (
      <aside className="set-nav flex min-h-0 flex-1 flex-col bg-worktree-sidebar">
        <div className="flex h-12 shrink-0 items-center border-b border-worktree-sidebar-divider px-3">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 text-[13px] text-muted-foreground"
            onClick={props.onBack}
          >
            <ArrowLeft className="size-4" />{msg("Back to app")}</Button>
        </div>
        <div className="border-b border-worktree-sidebar-divider px-3 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchInput}
              className="bg-background/60 pl-9 pr-14 text-[13px]"
              role="combobox"
              aria-expanded={isSearching && results.length > 0}
              aria-autocomplete="list"
              aria-controls={results.length ? searchId : undefined}
              aria-activedescendant={
                activeResult ? optionId(selected) : undefined
              }
              placeholder={msg("Search settings")}
              aria-label={msg("Search settings")}
              value={query}
              onChange={(e) => changeQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Escape" && query !== "") {
                  e.preventDefault();
                  changeQuery("");
                }
                if (!results.length) return;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const next =
                    (selected +
                      (e.key === "ArrowDown" ? 1 : -1) +
                      results.length) %
                    results.length;
                  setSelected(next);
                  document
                    .getElementById(optionId(next))
                    ?.scrollIntoView({ block: "nearest" });
                }
                if (e.key === "Enter" && activeResult) {
                  e.preventDefault();
                  open(activeResult.id, activeResult.target);
                }
              }}
            />
            {query ? (
              <Button
                variant="ghost"
                size="icon-xs"
                className="absolute right-1.5 top-1/2 -translate-y-1/2"
                aria-label={msg("Clear search")}
                onClick={() => {
                  changeQuery("");
                  searchInput.current?.focus();
                }}
              >
                <X />
              </Button>
            ) : searchShortcut?.length ? (
              <kbd className="settings-search-hint pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                {formatShortcut(searchShortcut)}
              </kbd>
            ) : null}
          </div>
        </div>
        {isSearching ? (
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek px-3 pt-2 pb-4">
            {results.length > 0 ? (
              <div
                id={searchId}
                role="listbox"
                aria-label={msg("Settings search results")}
                className="space-y-0.5"
              >
                {results.map((result, index) => (
                  <button
                    key={result.id + ":" + result.title}
                    id={optionId(index)}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={selected === index}
                    className={`flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-1 text-left outline-none transition-colors duration-150 ${selected === index ? "bg-worktree-sidebar-accent ring-1 ring-worktree-sidebar-ring/25" : "hover:bg-worktree-sidebar-accent/60"}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setSelected(index);
                      open(result.id, result.target);
                    }}
                  >
                    {renderIcon(
                      result.id,
                      "size-4 shrink-0 text-muted-foreground",
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block wrap-break-word text-[13px] leading-[18px]">
                        <MatchLabel name={result.title} query={query} />
                      </span>
                      <span className="block wrap-break-word text-xs text-muted-foreground">
                        {result.subtitle}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p
                role="status"
                className="px-3 py-6 text-center text-xs text-muted-foreground"
              >{msg("No settings match “")}{query.trim()}”
              </p>
            )}
            {matches.length > results.length && (
              <p className="px-3 pt-3 text-xs text-muted-foreground">
                {matches.length - results.length}{msg(" more · keep typing to narrow")}</p>
            )}
          </div>
        ) : (
          <>
            {showChecklist && (
              <div className="border-b border-worktree-sidebar-divider px-3 py-3">
                <button
                  type="button"
                  aria-current={tab === "onboarding" ? "page" : undefined}
                  aria-description={msg("{{v0}} of 5 complete", { v0: completedSteps })}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50 ${tab === "onboarding" ? "bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground" : "text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-accent/60 hover:text-worktree-sidebar-foreground"}`}
                  onClick={() => open("onboarding")}
                >
                  <span
                    className="settings-progress size-4 rounded-full"
                    aria-hidden="true"
                    style={{
                      background: `conic-gradient(currentColor ${completedSteps * 20}%, var(--border) 0)`,
                    }}
                  />{msg("Onboarding checklist")}</button>
              </div>
            )}
            <nav
              ref={navRef}
              aria-label={msg("Settings")}
              className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek px-3 py-4"
            >
              <div className="space-y-5">
                {Array.from(
                  new Set([...nav.map((item) => item.group), msg("Projects")]),
                ).map((group) => (
                  <div key={group} className="space-y-2">
                    <p className="px-3 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
                      {group}
                    </p>
                    <div className="space-y-1">
                      {nav
                        .filter(
                          (item) =>
                            item.group === group && item.id !== "onboarding",
                        )
                        .map(({ id, title }) => (
                          <button
                            key={id}
                            type="button"
                            data-settings-section={id}
                            aria-current={tab === id ? "page" : undefined}
                            className={`flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px] outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50 ${tab === id ? "bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground ring-1 ring-worktree-sidebar-ring/25" : "text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-accent/60 hover:text-worktree-sidebar-foreground"}`}
                            onClick={() => open(id)}
                          >
                            {renderIcon(id)}
                            <span className="truncate">{title}</span>
                          </button>
                        ))}
                      {group === msg("Projects") && ids.length === 0 && (
                        <span className="block px-3 text-xs text-muted-foreground">{msg("No projects added yet.")}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </nav>
          </>
        )}
      </aside>
    ),
  };

  const title = project?.displayName ?? msg(section?.[2] || "Project unavailable");
  const mainCol: ShellColumn = {
    id: "settings-main",
    kind: "main",
    toolbar: null,
    body: (
      <>
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-background px-5 text-sm">
          <nav
            aria-label={msg("Settings breadcrumb")}
            className="flex min-w-0 flex-1 items-center gap-2"
          >
            <span className="text-muted-foreground">{msg("Settings")}</span>
            <span aria-hidden="true" className="text-muted-foreground">
              /
            </span>
            <span aria-current="page" className="truncate">
              {title}
            </span>
          </nav>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={msg("Close settings")}
            onClick={props.onBack}
          >
            <X className="size-4" />
          </Button>
        </header>
        <div
          key={tab}
          className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek bg-background [scrollbar-gutter:stable]"
        >
          <div
            ref={content}
            className="set-inner mx-auto w-full max-w-[784px] px-8 pt-6 pb-24 select-text"
          >
            <header className="mb-6 space-y-2 border-b border-border/60 pb-5">
              <h1 className="text-2xl font-semibold leading-tight">{title}</h1>
              <p className="text-sm leading-6 text-muted-foreground">
                {project ? project.path : msg(sectionDescriptions[tab] || "")}
              </p>
            </header>
            <GlobalSections key={tab} tab={tab} />
            {tab === "stats" && <UsageStatsPane />}
            {project && <ProjectSettings project={project} />}
            {tab === "agents" && (
              <AgentConnections {...props} target={target} />
            )}
            {tab === "developer-permissions" && (
              <Permissions repo={props.repo} />
            )}
            {tab === "mcp-servers" && <MCPServers />}
          </div>
        </div>
      </>
    ),
  };
  return [navCol, mainCol];
}
