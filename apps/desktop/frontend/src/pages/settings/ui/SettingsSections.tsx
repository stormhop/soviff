import { MovingPill } from "../../../shared/ui/moving-pill";
import { formatKeys, osPlatform } from "../../../app/platform";
import { msg } from "../../../shared/i18n/use-translate";
import { UsageStatsPane } from "./stats/UsageStatsPane";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";
import { AgentConnections } from "./AgentConnections";
import { SkillsSettings } from "../../skills/SkillsSettings";
import { SkillsIcon } from "../../../shared/ui/rail-icons";
import { MCPServers } from "./PolicyEditors";
import { useRouterStore } from "../../../shared/router/hash-router";
import {
  ArrowLeft,
  Plus,
  X,
  BarChart3,
  Bell,
  Bot,
  Download,
  FolderGit2,
  GitBranch,
  Keyboard,
  ListChecks,
  MessageSquare,
  Network,
  Palette,
  Play,
  Plug,
  Search,
  ShieldCheck,
  Smartphone,
  SlidersHorizontal,
  SquareTerminal,
  TextCursorInput,
  UserCog,
  Monitor,
  PanelLeft,
  Wrench,
  ChevronRight,
  FileText,
  Workflow,
  ListFilter,
} from "lucide-react";
import { Hint } from "../../../shared/ui/Hint";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  getCommandShortcut,
  registerFocusHandler,
} from "../../../shared/commands";
import { useAppUpdateStore } from "../../../features/app-update/update-store";
import { useSettingsStore } from "../../../entities/settings/model/settings-store";
import { ProjectBadge } from "../../../entities/project/ui/ProjectBadge";
import { Dialog, DialogContent, DialogTitle } from "../../../shared/ui/dialog";
import { SelectField } from "../../../shared/ui/select";
import {
  agentKind,
  providerDisplayName,
} from "../../../entities/provider/model/types";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import {
  changedNames,
  changedProjectNames,
  type ProjectDefaults,
} from "./setting-defaults";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import {
  sections,
  sectionDescriptions,
  searchSettings,
  rankSettingsResults,
  rowId,
  projectRows,
  spaceRows,
  type Section,
  type SettingsTab,
} from "./settings-navigation";
import { descriptions } from "./SettingRow";
import { ProjectSettings } from "./ProjectSettings";
import { GlobalSections } from "./GlobalSections";
import { SpacePane } from "./spaces/SpacePane";
import { openSpaceDialog } from "../../../features/spaces/space-dialogs";
import { spaceName, useActiveSpace, useSpaces } from "../../../entities/space/model/spaces";
import { SpaceIcon } from "../../../entities/space/ui/SpaceIcon";
import "./settings.css";

const sectionIcons = {
  agents: Bot,
  maintenance: Wrench,
  skills: SkillsIcon,
  "mcp-servers": Plug,
  accounts: UserCog,
  orchestration: Network,
  onboarding: ListChecks,
  general: SlidersHorizontal,
  "workspace-cleanup": FolderGit2,
  updates: Download,
  remote: Smartphone,
  git: GitBranch,
  terminal: SquareTerminal,
  "quick-commands": Play,
  appearance: Palette,
  "chat-ui": MessageSquare,
  input: TextCursorInput,
  notifications: Bell,
  shortcuts: Keyboard,
  stats: BarChart3,
  "developer-permissions": ShieldCheck,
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
  initialTab: SettingsTab;
  onBack: () => void;
};
const projectPanels = [
  ["project", "General", FolderGit2],
  ["worktrees", "Worktrees", GitBranch],
  ["scripts", "Setup and archive", Workflow],
  ["files", "Project files", FileText],
] as const;

export function projectPanel(target?: string) {
  if (!target) return "project";
  if (
    [
      "worktrees",
      "default-worktree-base",
      "project-branch-prefix",
      "refresh-local-base",
      "worktree-location",
      "worktree-shared-paths",
    ].includes(target)
  )
    return "worktrees";
  if (
    [
      "scripts",
      "setup-script",
      "archive-script",
      "when-to-run-setup",
      "command-source",
      "agent-startup",
      "shared-setup-trust",
      "sparse-checkout-presets",
    ].includes(target)
  )
    return "scripts";
  if (
    ["files", "soviff-yaml", "mcp-configs", "instruction-files"].includes(
      target,
    )
  )
    return "files";
  return "project";
}

const folderRows = projectRows
  .split("|")
  .filter((name) => {
    const panel = projectPanel(rowId(name));
    return panel === "project" || (panel === "files" && name !== "soviff.yaml");
  })
  .join("|");

export function SettingsSections(props: SettingsProps) {
  const projects = useProjectsStore((state) => state.byId);
  const ids = useProjectsStore((state) => state.ids);
  const currentProjectId = ids.find((id) => projects[id].path === props.repo);
  const spaces = useSpaces();
  const activeSpace = useActiveSpace();
  const legacy: Partial<Record<SettingsTab, SettingsTab>> = {
    providers: "agents",
    integrations: activeSpace && `space-${activeSpace.id}`,
    harness: "agents",
    keyboard: "shortcuts",
    permissions: "developer-permissions",
    instructions: currentProjectId ? `repo-${currentProjectId}` : "mcp-servers",
  };
  const route = useRouterStore((state) => state.route);
  const routeTarget =
    route.screen === "settings"
      ? (route.target ??
        (props.initialTab === "instructions" ? "instruction-files" : undefined))
      : undefined;
  const target =
    routeTarget === undefined && props.initialTab === "teams" ? "teams" : routeTarget === "save-summary-as-png" ? "share-png" : routeTarget === "delete-agent-history-with-workspace"
      ? "delete-chats-with-deleted-workspaces"
      : routeTarget;
  const requestedTab = legacy[props.initialTab] || props.initialTab;
  const inputSettings = sections.find(([, id]) => id === "input");
  let tab = requestedTab;
  if (osPlatform === "win" && tab === "developer-permissions") tab = "general";
  if (tab === "teams") tab = "orchestration";
  if (
    target &&
    (tab === "general" || tab === "appearance") &&
    inputSettings?.[3].split("|").some((name) => rowId(name) === target)
  )
    tab = "input";
  if (tab === "agents" && target === "keep-computer-awake") tab = "general";
  if (tab === "agents" && target === "agent-session-search")
    tab = "maintenance";
  if (tab === "agents" && target === "generated-chat-titles") tab = "chat-ui";
  if (tab === "agents" && target === "share-codex-history-across-accounts")
    tab = "accounts";
  if (tab === "agents" && routeTarget === "delete-agent-history-with-workspace")
    tab = "workspace-cleanup";
  if (tab === "terminal" && target === "ask-before-closing-running-terminals")
    tab = "general";
  if (
    tab === "general" &&
    (target === "rebuild-search-index" ||
      target === "export-diagnostics" ||
      target === "agent-session-search")
  )
    tab = "maintenance";
  if (
    tab === "general" &&
    (target === "workspace-directory" || target === "default-new-worktree-name")
  )
    tab = "workspace-cleanup";
  if (tab === "appearance" && target === "interface-language") tab = "general";
  const space = spaces.find((item) => "space-" + item.id === tab);
  const project = tab.startsWith("repo-") ? projects[tab.slice(5)] : undefined;
  const { data: projectDefaults } = useQuery({
    enabled: Boolean(project),
    queryKey: ["project-defaults", project?.id],
    queryFn: () => api<ProjectDefaults>("project/defaults", { id: project?.id }),
    staleTime: Infinity,
  });
  const panels = project?.kind === "folder"
    ? projectPanels.filter(([id]) => id === "project" || id === "files")
    : projectPanels;
  const requestedPanel = projectPanel(target);
  const panel = panels.some(([id]) => id === requestedPanel)
    ? requestedPanel
    : "project";
  const [modified, setModified] = useState(false);
  const [showNav, setShowNav] = useState(false);
  const [query, setQuery] = useState("");
  const [selection, setSelected] = useState(0);
  const searchId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const previousTarget = useRef<string | undefined>(undefined);
  const settings = useSettingsStore((s) => s.settings);
  const updateWaiting = useAppUpdateStore((s) => s.state === "available" || s.state === "ready");
  const { shortcutOverrides } = settings;
  const searchShortcut =
    "search-settings" in shortcutOverrides
      ? shortcutOverrides["search-settings"][0]
      : getCommandShortcut("search-settings");
  const changed = changedNames(settings);
  const provider =
    tab === "agents" || tab === "accounts"
      ? props.providers.find((p) =>
          props.providerId
            ? p.id === props.providerId
            : target &&
              (p.id === target ||
                agentKind(p) === target ||
                [
                  p.name + " permissions",
                  p.name + " command",
                  p.name + " arguments",
                  "Enable " + p.name,
                ].some((n) => rowId(n) === target) ||
                (tab === "accounts" &&
                  (target === agentKind(p) + "-rate-limits" ||
                    (p.kind === "codex" &&
                      (target === "share-codex-history-across-accounts" ||
                        target === "skip-codex-reset-confirmation")) ||
                    (p.kind === "claude" && target === "poll-claude-usage")))),
        )
      : undefined;
  const kind = provider && agentKind(provider);
  const accountProvider =
    kind && ["codex", "claude", "antigravity"].includes(kind)
      ? kind
      : undefined;
  const activeTab =
    tab === "accounts"
      ? "agents"
      : tab === "quick-commands"
        ? "terminal"
        : tab === "onboarding"
          ? "maintenance"
          : tab;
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
    ...spaces.map((item): Section => ["Spaces", `space-${item.id}`, spaceName(item), spaceRows]),
    ...ids.map((id): Section => [
      "Projects",
      `repo-${id}`,
      projects[id].displayName,
      projects[id].kind === "folder" ? folderRows : projectRows,
    ]),
  ];
  const nav = searchSettings(
    sections.filter((item) => item[0] !== "More"),
    "",
  );
  const isSearching = modified || query.trim() !== "";
  const projectChanges = project
    ? changedProjectNames(project, projectDefaults)
    : "";
  const modifiedSections: readonly Section[] = project
    ? [["Projects", tab, project.displayName, projectChanges]]
    : sections;
  const matches = modified
    ? modifiedSections.flatMap(([, id, title, names]) =>
        names
          .split("|")
          .filter(
            (name) =>
              name &&
              (project || changed.has(name)) &&
              (name + " " + msg(name) + " " + msg(title))
                .toLowerCase()
                .includes(query.trim().toLowerCase()) &&
              !(id === "appearance" && name === "Dark theme"),
          )
          .map((name) => ({
            id,
            title: msg(name),
            subtitle: project ? title : msg(title),
            target: rowId(name),
          })),
      )
    : rankSettingsResults(items, query, descriptions);
  const results = modified ? matches : matches.slice(0, 40);
  const selected = Math.min(selection, Math.max(0, results.length - 1));
  const activeResult = results[selected];
  const optionId = (index: number) => searchId + "-" + index;
  function changeQuery(value: string) {
    setQuery(value);
    setSelected(0);
  }
  const section = items.find((item) => item[1] === tab);
  function open(id: SettingsTab, target?: string) {
    setShowNav(false);
    useRouterStore
      .getState()
      .navigate({ screen: "settings", settingsSection: id, target });
  }
  const attachContent = useCallback((root: HTMLDivElement | null) => {
    content.current = root;
    if (
      !root ||
      !target ||
      target === kind ||
      projectPanels.some(([id]) => id === target)
    )
      return;
    let frame = 0;
    let highlighted: HTMLElement | undefined;
    const reveal = () => {
      const id =
        target === "agent-session-search" ? "rebuild-search-index" : target;
      const element = root.querySelector<HTMLElement>("#" + CSS.escape(id));
      if (!element || !root.contains(element)) return;
      const group = element.matches(".settings-group");
      if (!group) {
        highlighted = element;
        element.classList.add("setting-revealed");
      }
      const details = element.closest("details");
      if (details) details.open = true;
      frame = requestAnimationFrame(() => {
        const viewport = root.parentElement?.getBoundingClientRect();
        const rect = element.getBoundingClientRect();
        if (viewport && rect.top >= viewport.top && rect.bottom <= viewport.bottom) return;
        element.scrollIntoView({ block: group ? "start" : "center" });
      });
      observer.disconnect();
    };
    const observer = new MutationObserver(reveal);
    observer.observe(root, { childList: true, subtree: true });
    reveal();
    return () => {
      observer.disconnect();
      content.current = null;
      highlighted?.classList.remove("setting-revealed");
      cancelAnimationFrame(frame);
    };
  }, [target, kind]);

  useEffect(() => {
    return registerFocusHandler("settings-search", () => {
      if (window.innerWidth <= 680) setShowNav(true);
      searchInput.current?.focus();
      searchInput.current?.select();
    });
  }, []);

  const [navigationList, setNavigationList] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (showNav) searchInput.current?.focus();
    if (isSearching) return;
    const nav = navigationList;
    const active = nav?.querySelector("[aria-current=page]");
    if (!nav || !active) return;
    const bounds = nav.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.top < bounds.top || item.bottom > bounds.bottom)
      active.scrollIntoView({ block: "center" });
  }, [navigationList, tab, isSearching, ids.length, showNav]);

  useEffect(() => {
    if (!target && previousTarget.current)
      content.current?.parentElement?.scrollTo(0, 0);
    previousTarget.current = target;
  }, [target]);

  function renderIcon(id: SettingsTab, className = "size-3.5 shrink-0") {
    const repo = id.startsWith("repo-") ? projects[id.slice(5)] : undefined;
    if (repo)
      return (
        <span aria-hidden="true" className="contents">
          <ProjectBadge project={repo} />
        </span>
      );
    const area = id.startsWith("space-") && spaces.find((item) => "space-" + item.id === id);
    if (area) return <SpaceIcon space={area} className={className} />;
    const Icon = sectionIcons[id as keyof typeof sectionIcons] ?? FolderGit2;
    return <Icon className={className} />;
  }

  const title = provider
    ? providerDisplayName(provider.name)
    : project
      ? msg(projectPanels.find(([key]) => key === panel)![1])
      : space ? spaceName(space) : msg(section?.[2] || "Project unavailable");
  const clear = () => {
    changeQuery("");
    setModified(false);
  };
  function navButton(
    id: SettingsTab,
    name: string,
    current: boolean,
    icon: React.ReactNode,
    anchor?: string,
  ) {
    return (
      <button
        key={anchor || id}
        type="button"
        className="settings-nav-item"
        data-settings-section={id}
        aria-current={current ? "page" : undefined}
        onClick={() => {
          clear();
          open(id, anchor);
        }}
      >
        {icon}
        <span className="min-w-0">{name}</span>
        {id === "updates" && updateWaiting && (
          <span role="img" aria-label={msg("Update available")} className="settings-nav-dot" />
        )}
      </button>
    );
  }
  const navigation = (
    <aside className="set-nav flex min-h-0 flex-1 flex-col bg-worktree-sidebar">
      <div className="flex h-[46px] shrink-0 items-center justify-between px-4">
        <Button
          className="settings-nav-toggle"
          size="icon-sm"
          variant="ghost"
          aria-label={msg("Back")}
          onClick={() => setShowNav(false)}
        >
          <ArrowLeft />
        </Button>
        <DialogTitle className="text-base font-semibold">
          {msg("Settings")}
        </DialogTitle>
        <Hint label={msg("Show modified settings")}>
          <Button
            size="icon-xs"
            variant={modified ? "secondary" : "ghost"}
            aria-label={msg("Show modified settings")}
            aria-pressed={modified}
            onClick={() => {
              setModified(!modified);
              setSelected(0);
            }}
          >
            <ListFilter />
          </Button>
        </Hint>
      </div>
      <div className="px-3 pb-2 space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchInput}
            className={osPlatform === "win" ? "h-7 bg-card pl-8 pr-14 text-ui" : "h-7 bg-card pl-8 pr-9 text-ui"}
            role="combobox"
            aria-expanded={isSearching && results.length > 0}
            aria-autocomplete="list"
            aria-controls={results.length ? searchId : undefined}
            aria-activedescendant={
              activeResult ? optionId(selected) : undefined
            }
            placeholder={msg(osPlatform === "win" ? "Search" : "Search settings")}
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
              {formatKeys(searchShortcut)}
            </kbd>
          ) : null}
        </div>
        <SelectField
          aria-label={msg("Settings scope")}
          className="w-full min-w-0"
          size="sm"
          value={project ? project.id : ""}
          onValueChange={(id) => {
            clear();
            open(
              id ? `repo-${id}` : "general",
              id && project && (projects[id]?.kind === "git" || panel === "files")
                ? panel
                : undefined,
            );
          }}
          options={[
            {
              value: "",
              label: (
                <span className="flex items-center gap-2">
                  <Monitor className="size-4" />
                  {msg("Application")}
                </span>
              ),
            },
            ...ids.map((id) => ({
              value: id,
              label: (
                <span className="flex min-w-0 items-center gap-2">
                  <ProjectBadge project={projects[id]} />
                  <span className="truncate">{projects[id].displayName}</span>
                </span>
              ),
            })),
          ]}
        />
      </div>
      {modified && (
        <div className="px-4 py-1 text-xs text-muted-foreground">
          {msg("Modified settings")}
        </div>
      )}
      {isSearching ? (
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek px-3 pt-2 pb-4">
          {results.length > 0 ? (
            <div
              id={searchId}
              role="listbox"
              aria-label={msg("Settings search results")}
              className="settings-results space-y-0.5"
            >
              {results.map((result, index) => (
                <button
                  key={result.id + ":" + (result.target || result.title)}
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
                    <span className="block wrap-break-word text-ui leading-[18px]">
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
            >
              {modified && !query ? (
                msg("No modified settings")
              ) : (
                <>
                  {msg("No settings match “")}
                  {query.trim()}
                  {msg("”")}
                </>
              )}
            </p>
          )}
          {matches.length > results.length && (
            <p className="px-3 pt-3 text-xs text-muted-foreground">
              {matches.length - results.length}
              {msg(" more · keep typing to narrow")}
            </p>
          )}
        </div>
      ) : (
        <>
          <nav
            ref={setNavigationList}
            aria-label={msg("Settings")}
            className="pill-host min-h-0 flex-1 overflow-y-auto scrollbar-sleek px-3 pb-3"
          >
            {project ? (
              <>
                <p>{msg("Project")}</p>
                {panels.map(([id, name, Icon]) =>
                  navButton(tab, msg(name), panel === id, <Icon />, id),
                )}
              </>
            ) : (
              <>
                <div>
                  <p>{msg("Spaces")}</p>
                  {spaces.map((item) => navButton(`space-${item.id}`, spaceName(item), space?.id === item.id, renderIcon(`space-${item.id}`)))}
                  <button type="button" className="settings-nav-item" onClick={() => openSpaceDialog({ kind: "create" })}>
                    <Plus />
                    <span className="min-w-0">{msg("New space…")}</span>
                  </button>
                </div>
              {Array.from(new Set(nav.map((item) => item.group))).map(
                (group) => (
                  <div key={group}>
                    <p>{group}</p>
                    {nav
                      .filter((entry) => entry.group === group)
                      .map(({ id, title }) =>
                        navButton(id, title, activeTab === id, renderIcon(id)),
                      )}
                  </div>
                ),
              )}
              </>
            )}
            <MovingPill selector='.settings-nav-item[aria-current="page"]' watch="aria-current" />
          </nav>
        </>
      )}
      <div className="mx-3 shrink-0 py-2">
        {isSearching ? (
          <button className="settings-nav-item" onClick={clear}>
            <ArrowLeft />
            {msg("All sections")}
          </button>
        ) : project ? (
          navButton("general", msg("Application"), false, <ArrowLeft />)
        ) : (
          navButton(
            "stats",
            msg("Stats & Usage"),
            tab === "stats",
            <BarChart3 />,
          )
        )}
      </div>
    </aside>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onBack();
      }}
    >
      <DialogContent
        size="flush"
        showCloseButton={false}
        aria-label={msg("Settings")}
        aria-describedby={undefined}
        className="settings-dialog"
        overlayClassName="settings-scrim"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          content.current?.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(e) => {
          if (showNav) {
            e.preventDefault();
            setShowNav(false);
          } else if (isSearching) {
            e.preventDefault();
            clear();
          } else if (
            e.target instanceof HTMLElement &&
            e.target.closest(
              '[data-settings-draft="true"],[contenteditable=true]',
            )
          )
            e.preventDefault();
          else if (provider || tab === "accounts") {
            e.preventDefault();
            open("agents");
          }
        }}
      >
        <div className="settings-layout" data-nav-open={showNav}>
          {navigation}
          <div className="settings-sheet flex min-h-0 min-w-0 flex-col">
            <header className="settings-header">
              <Button
                className="settings-nav-toggle"
                size="icon-sm"
                variant="ghost"
                aria-label={msg("Settings sections")}
                onClick={() => setShowNav(!showNav)}
              >
                <PanelLeft />
              </Button>
              {provider || tab === "accounts" ? (
                <>
                  <button
                    className="inline-flex items-center gap-2"
                    onClick={() => {
                      clear();
                      open("agents");
                    }}
                  >
                    <ArrowLeft className="size-4" />
                    {msg("Providers")}
                  </button>
                  <ChevronRight className="size-3" />
                  {title}
                </>
              ) : project ? (
                <span className="truncate">{project.displayName}</span>
              ) : tab === "stats" ? (
                msg("Application")
              ) : (
                msg(
                  space ? "Spaces" : sections.find(([, id]) => id === activeTab)?.[0] ||
                    "Settings",
                )
              )}
              <span className="flex-1" />
              <kbd>esc</kbd>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={msg("Close settings")}
                onClick={props.onBack}
              >
                <X />
              </Button>
            </header>
            <div
              key={tab + panel + (provider?.id || "")}
              className="settings-scroll min-h-0 flex-1 overflow-y-auto scrollbar-sleek"
            >
              <div
                ref={attachContent}
                tabIndex={-1}
                className="set-inner w-full select-text outline-none"
              >
                {!space && (
                  <header className="mb-5 space-y-1">
                    <h1 className="flex items-center gap-2 font-semibold">
                      {provider && (
                        <span aria-hidden="true">
                          <AgentIcon agent={provider.id} className="size-6" />
                        </span>
                      )}
                      {title}
                    </h1>
                    {!provider && (
                      <p className="text-sm text-muted-foreground wrap-anywhere">
                        {project
                          ? project.path
                          : msg(sectionDescriptions[tab] || "")}
                      </p>
                    )}
                  </header>
                )}
                {project && (
                  <ProjectSettings
                    key={project.id}
                    project={project}
                    panel={panel}
                    defaults={projectDefaults}
                  />
                )}
                {space && <SpacePane key={space.id} space={space} />}
                {tab === "stats" && <UsageStatsPane />}
                {tab === "skills" && <SkillsSettings />}
                {tab === "mcp-servers" && <MCPServers target={target} />}
                {tab === "agents" || tab === "accounts" ? (
                  <>
                    {(accountProvider || (tab === "accounts" && !provider)) && (
                      <GlobalSections
                        tab="accounts"
                        provider={accountProvider}
                      />
                    )}
                    {(tab === "agents" || provider) && (
                      <AgentConnections
                        key={provider?.id || "all"}
                        {...props}
                        providerId={provider?.id || ""}
                        target={target}
                      />
                    )}
                  </>
                ) : (
                  !project && !space && (
                    <GlobalSections
                      key={tab === "terminal" ? target : tab}
                      tab={activeTab === "terminal" ? "terminal" : tab}
                      target={
                        tab === "quick-commands"
                          ? target || "quick-commands"
                          : target
                      }
                    />
                  )
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
