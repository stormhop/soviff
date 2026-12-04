import { UsageStatsPane } from "./stats/UsageStatsPane";
import { useEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";
import { AgentConnections } from "./AgentConnections";
import { MCPServers, Permissions } from "./PolicyEditors";
import { useRouterStore } from "../../../shared/router/hash-router";
import { ArrowLeft, BarChart3, Bell, Blocks, Bot, Brush, CalendarClock, FlaskConical, FolderGit2, GitBranch, Globe, History, Keyboard, ListChecks, Lock, MessageSquare, Network, Palette, Play, Plug, Search, ShieldCheck, SlidersHorizontal, SquareTerminal, TextCursorInput, UserCog, Wrench } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import type { ShellColumn } from "../../../widgets/app-shell/ui/AppShell";
import { useProjectsStore } from "../../../entities/project/model/projects-store";
import {
  SETTINGS_TARGET_HIGHLIGHT_MS,
  sections,
  sectionDescriptions,
  searchSettings,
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
  "agents": Bot,
  "mcp-servers": Plug,
  "accounts": UserCog,
  "orchestration": Network,
  "onboarding": ListChecks,
  "general": SlidersHorizontal,
  "workspace-cleanup": Brush,
  "integrations": Blocks,
  "automations": CalendarClock,
  "session-history": History,
  "git": GitBranch,
  "task-sources": ListChecks,
  "terminal": SquareTerminal,
  "quick-commands": Play,
  "browser": Globe,
  "appearance": Palette,
  "chat-ui": MessageSquare,
  "input": TextCursorInput,
  "notifications": Bell,
  "shortcuts": Keyboard,
  "stats": BarChart3,
  "developer-permissions": ShieldCheck,
  "privacy": Lock,
  "advanced": Wrench,
  "dev-tools": Wrench,
  "experimental": FlaskConical,
};

function MatchLabel({ name, query }: { name: string; query: string }) {
  const term = query.trim().toLowerCase();
  const start = name.toLowerCase().indexOf(term);
  if (start < 0) return name;
  return <>{name.slice(0, start)}<mark className="bg-accent text-accent-foreground">{name.slice(start, start + term.length)}</mark>{name.slice(start + term.length)}</>;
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
  const target = route.screen === "settings" ? route.target : undefined;
  const requestedTab = legacy[props.initialTab] || props.initialTab;
  const inputSettings = sections.find(([, id]) => id === "input");
  const tab = requestedTab === "general" && target && inputSettings?.[3].split("|").some(name => rowId(name) === target)
    ? "input" : requestedTab === "agents" && target === "agent-session-search" ? "session-history" : requestedTab;
  const project = tab.startsWith("repo-") ? projects[tab.slice(5)] : undefined;
  const [query, setQuery] = useState("");
  const agentRows = props.providers
    .flatMap((p) => [
      "Enable " + p.name,
      p.name + " permissions",
      p.name + " arguments",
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
  const results = searchSettings(items, query, descriptions);
  const section = items.find((item) => item[1] === tab);
  function open(id: SettingsTab, target?: string) {
    useRouterStore
      .getState()
      .navigate({ screen: "settings", settingsSection: id, target });
  }
  useEffect(() => {
    if (!props.active || !target) return;
    const root = document.querySelector(".set-inner");
    if (!root) return;
    let timer: ReturnType<typeof setTimeout>;
    let element: HTMLElement | null = null;
    const reveal = () => {
      element = document.getElementById(tab === "session-history" && target === "agent-session-search" ? "rebuild-search-index" : target);
      if (!element || !root.contains(element)) return;
      const details = element.closest("details");
      if (details) details.open = true;
      element.scrollIntoView({ block: "center" });
      element.classList.add("settings-target");
      timer = setTimeout(
        () => element?.classList.remove("settings-target"),
        SETTINGS_TARGET_HIGHLIGHT_MS,
      );
      observer.disconnect();
    };
    const observer = new MutationObserver(reveal);
    observer.observe(root, { childList: true, subtree: true });
    reveal();
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      element?.classList.remove("settings-target");
    };
  }, [props.active, target, tab, project?.id]);
  useEffect(() => {
    if (!props.active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        const target = e.target as HTMLElement | null;
        if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
        props.onBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.active, props.onBack]);

  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!props.active) {
      setQuery("");
      return;
    }
    if (query.trim()) return;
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
  }, [props.active, tab, query, ids.length]);

  const navCol: ShellColumn = {
    id: "settings-nav",
    kind: "side",
    width: 280,
    toolbar: null,
    body: (
      <aside className="set-nav flex min-h-0 flex-1 flex-col bg-worktree-sidebar">
        <div className="flex h-12 shrink-0 items-center border-b border-worktree-sidebar-divider px-3">
          <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-[13px] text-muted-foreground" onClick={props.onBack}><ArrowLeft className="size-4" />Back to app</Button>
        </div>
        <div className="border-b border-worktree-sidebar-divider px-3 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="bg-background/60 pl-9 text-[13px]"
              type="search"
              placeholder="Search settings"
              aria-label="Search settings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && results[0])
                  open(
                    results[0].id,
                    results[0].matches[0] && rowId(results[0].matches[0]),
                  );
              }}
            />
          </div>
        </div>
        <nav ref={navRef} aria-label="Settings" className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek px-3 py-4">
          <div className="space-y-5">
            {Array.from(new Set(results.map(item => item.group))).map(group => (
              <div key={group} className="space-y-2">
                <p className="px-3 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">{group}</p>
                <div className="space-y-1">
                  {results.filter(item => item.group === group).map(({ id, title, matches }) => {
                    const Icon = sectionIcons[id as keyof typeof sectionIcons] ?? FolderGit2;
                    return <div key={id}>
                      <button type="button" aria-current={tab === id ? "page" : undefined}
                        className={`flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px] outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50 ${tab === id ? "bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground ring-1 ring-worktree-sidebar-ring/25" : "text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-accent/60 hover:text-worktree-sidebar-foreground"}`}
                        onClick={() => open(id, matches[0] && rowId(matches[0]))}>
                        <Icon className="size-4 shrink-0" /><span className="truncate">{title}</span>
                      </button>
                      {matches.map(name => <button key={name} className="settings-match" onClick={() => open(id, rowId(name))}><MatchLabel name={name} query={query} /></button>)}
                    </div>;
                  })}
                </div>
              </div>
            ))}
          </div>
          {results.length === 0 && <p role="status">No matching settings</p>}
        </nav>
      </aside>
    ),
  };

  const mainCol: ShellColumn = {
    id: "settings-main",
    kind: "main",
    toolbar: null,
    body: (
      <div key={tab} className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek bg-background [scrollbar-gutter:stable]">
        <div className="set-inner mx-auto w-full max-w-[784px] px-8 pt-6 pb-24 select-text">
          <header className="mb-6 space-y-2 border-b border-border/60 pb-5">
            <h1 className="text-2xl font-semibold leading-tight">{section?.[2] || "Project unavailable"}</h1>
            <p className="text-sm leading-6 text-muted-foreground">{project ? project.path : sectionDescriptions[tab]}</p>
          </header>
          <GlobalSections key={tab} tab={tab} providers={props.providers} />
          {tab === "stats" && <UsageStatsPane />}
          {project && <ProjectSettings project={project} />}
          {tab === "agents" && <AgentConnections {...props} target={target} />}
          {tab === "developer-permissions" && <Permissions repo={props.repo} />}
          {tab === "mcp-servers" && <MCPServers />}
        </div>
      </div>
    ),
  };
  return [navCol, mainCol];
}
