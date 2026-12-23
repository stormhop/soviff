import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronDown, Download, Plus } from "lucide-react";
import { useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { relativeTime } from "../../shared/lib/relative-time";
import { Button } from "../../shared/ui/button";
import { EmptyState } from "../../shared/ui/empty-state";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { useRefresh } from "../../shared/ui/refresh-icon";
import { SelectField } from "../../shared/ui/select";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import {
  RAIL_PAGE_HIDE_NARROW,
  RailPage,
  RailPageBody,
  RailPageFilters,
  RailPageHeader,
  RailPagePrimaryButton,
  RailPageRefreshButton,
  RailPageScroll,
  RailPageSearchInput,
  RailPageToolbar,
  RailPageViews,
} from "../rail-page/RailPage";
import { InstallSkillsDialog } from "./InstallSkillsDialog";
import { NewSkillDialog } from "./NewSkillDialog";
import { SkillDialog, skillOrigin } from "./SkillDialog";
import {
  agentNames,
  matchSkills,
  skillAgents,
  skillsQuery,
  visibleSources,
  type Skill,
  type SkillSource,
  type SkillView,
} from "./skills";

const none: never[] = [];
const skillKey = (skill: Skill) => skill.path;

function SourcesMenu({ sources }: { sources: SkillSource[] }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost-muted" size="toolbar">
          {msg("Sources: {{count}}", { count: sources.length })}
          <ChevronDown className="size-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] p-0">
        <ul aria-label={msg("Skill folders")} className="scrollbar-sleek max-h-80 overflow-y-auto overscroll-none py-1.5">
          {sources.map((source) => (
            <li key={source.id} className="px-3 py-1.5">
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className="truncate">{[source.project, msg(source.label)].filter(Boolean).join(" · ")}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {source.exists ? source.count : msg("Folder not found")}
                </span>
              </div>
              <div className="font-mono text-2xs text-muted-foreground select-text [overflow-wrap:anywhere]">{source.path}</div>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function SkillRow({ skill, onOpen }: { skill: Skill; onOpen: (path: string) => void }) {
  return (
    <button
      type="button"
      aria-label={skill.name}
      className="rail-page-row-gutter flex w-full min-w-0 items-start gap-4 border-b border-border py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent"
      onClick={() => onOpen(skill.path)}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui font-medium">{skill.name}</span>
        <span className="block h-4 truncate text-xs text-muted-foreground">{skill.description}</span>
      </span>
      <span className={"max-w-[45%] shrink-0 truncate pt-0.5 text-xs text-muted-foreground tabular-nums " + RAIL_PAGE_HIDE_NARROW}>
        {[skillOrigin(skill), agentNames(skill.agents), skill.updated && relativeTime(skill.updated)].filter(Boolean).join(" · ")}
      </span>
    </button>
  );
}

export function SkillsPage() {
  useLanguage();
  const catalog = useQuery(skillsQuery);
  const { refresh, refreshing } = useRefresh(() => catalog.refetch(), catalog.isFetching);
  const [view, setView] = useState<SkillView>("all");
  const [agent, setAgent] = useState("");
  const [project, setProject] = useState("");
  const [search, setSearch] = useState("");
  const [opened, setOpened] = useState<Skill>();
  const [dialog, setDialog] = useState<"new" | "install">();
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const skills = catalog.data?.skills ?? none;
  const sources = catalog.data?.sources ?? none;
  const matches = useMemo(() => matchSkills(skills, { agent, project, search }), [skills, agent, project, search]);
  const rows = view === "all" ? matches : matches.filter((skill) => skill.kind === view);
  const count = (kind: SkillView) => kind === "all" ? matches.length : matches.filter((skill) => skill.kind === kind).length;
  const projects = new Map(skills.flatMap((skill) => skill.projectId ? [[skill.projectId, skill.project ?? ""] as const] : []));
  const current = opened && (skills.find((skill) => skill.path === opened.path) ?? opened);
  const open = (path: string) => setOpened(skills.find((skill) => skill.path === path));

  return (
    <RailPage>
      <RailPageHeader
        title={msg("Skills")}
        scope={catalog.data && <SourcesMenu sources={visibleSources(sources)} />}
      >
        <Button
          variant="outline"
          size="toolbar"
          aria-label={msg("Install from link")}
          disabled={!catalog.data}
          onClick={() => setDialog("install")}
        >
          <Download className="size-3.5" />
          <span className={RAIL_PAGE_HIDE_NARROW}>{msg("Install from link")}</span>
        </Button>
        <RailPagePrimaryButton
          label={msg("New skill")}
          icon={<Plus className="size-3.5" />}
          disabled={!catalog.data}
          onClick={() => setDialog("new")}
        />
        <RailPageRefreshButton label={msg("Refresh")} busy={refreshing} onRefresh={() => void refresh()} />
      </RailPageHeader>
      <RailPageToolbar
        start={
          <RailPageViews<SkillView>
            label={msg("Skill type")}
            value={view}
            onValueChange={setView}
            items={[
              { value: "all", label: msg("All"), count: count("all") },
              { value: "home", label: msg("Personal"), count: count("home") },
              { value: "project", label: msg("Projects"), count: count("project") },
              { value: "plugin", label: msg("Plugins"), count: count("plugin") },
            ]}
          />
        }
        end={
          <>
            <RailPageFilters count={Number(agent !== "") + Number(project !== "")}>
              <SelectField
                aria-label={msg("Agent")}
                size="sm"
                className="w-full"
                value={agent}
                onValueChange={setAgent}
                options={[
                  { value: "", label: msg("All agents") },
                  ...skillAgents.map(({ id, name }) => ({ value: id, label: name })),
                ]}
              />
              <SelectField
                aria-label={msg("Project")}
                size="sm"
                className="w-full"
                value={project}
                onValueChange={setProject}
                options={[
                  { value: "", label: msg("All projects") },
                  ...[...projects].map(([value, label]) => ({ value, label })),
                ]}
              />
            </RailPageFilters>
            <RailPageSearchInput
              value={search}
              onChange={setSearch}
              onClear={() => setSearch("")}
              placeholder={msg("Search skills")}
              ariaLabel={msg("Search skills")}
            />
          </>
        }
      />
      <RailPageBody>
        {rows.length > 0 ? (
          <RailPageScroll ref={setScroll} className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto overscroll-none">
            <VirtualizedList
              rows={rows}
              getRowKey={skillKey}
              estimateRowHeightPx={53}
              scrollElement={scroll}
              renderRow={(skill) => <SkillRow skill={skill} onOpen={open} />}
            />
          </RailPageScroll>
        ) : catalog.error ? (
          <EmptyState
            icon={BookOpen}
            tone="alert"
            title={msg("Could not load skills")}
            description={msg(catalog.error.message)}
            action={msg("Retry")}
            onAction={() => void catalog.refetch()}
          />
        ) : catalog.data && (skills.length > 0 && (search || agent || project) ? (
          <EmptyState
            icon={BookOpen}
            title={msg("No matches")}
            action={msg("Clear filters")}
            onAction={() => {
              setSearch("");
              setAgent("");
              setProject("");
            }}
          />
        ) : (
          <EmptyState
            icon={BookOpen}
            title={msg("No skills here yet")}
            description={msg("A skill is a folder with instructions that agents load when a task needs them.")}
            action={msg("New skill")}
            onAction={() => setDialog("new")}
          />
        ))}
      </RailPageBody>
      {current && <SkillDialog key={current.path} skill={current} onClose={() => setOpened(undefined)} />}
      {dialog === "new" && <NewSkillDialog sources={sources} onClose={() => setDialog(undefined)} />}
      {dialog === "install" && <InstallSkillsDialog sources={sources} onClose={() => setDialog(undefined)} />}
    </RailPage>
  );
}
