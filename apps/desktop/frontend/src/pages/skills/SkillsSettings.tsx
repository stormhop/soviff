import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download, Plus } from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { relativeTime } from "../../shared/lib/relative-time";
import { Button } from "../../shared/ui/button";
import { EmptyState } from "../../shared/ui/empty-state";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { SkillsIcon } from "../../shared/ui/rail-icons";
import { useRefresh } from "../../shared/ui/refresh-icon";
import { SkeletonRows } from "../../shared/ui/skeleton";
import { RailPageFilters, RailPageRefreshButton, RailPageSearchInput } from "../rail-page/RailPage";
import { SelectField } from "../../shared/ui/select";
import { AgentAccess } from "../settings/ui/integrations/AgentAccess";
import { SettingsGroup } from "../settings/ui/SettingsGroup";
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
} from "./skills";

const none: never[] = [];

function SourcesMenu({ sources }: { sources: SkillSource[] }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost-muted" size="sm">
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

function SkillRow({ skill, onOpen }: { skill: Skill; onOpen: (skill: Skill) => void }) {
  const origin = skill.kind === "project" ? skill.project : skill.kind === "plugin" ? skillOrigin(skill) : "";
  return (
    <button
      type="button"
      aria-label={skill.name}
      className="flex w-full min-w-0 cursor-pointer items-start gap-4 px-2 py-2 text-left outline-none hover:bg-accent focus-visible:bg-accent"
      onClick={() => onOpen(skill)}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui font-medium">{skill.name}</span>
        <span className="block h-4 truncate text-xs text-muted-foreground">{skill.description}</span>
      </span>
      <span className="max-w-[45%] shrink-0 truncate pt-0.5 text-xs text-muted-foreground tabular-nums">
        {[origin, agentNames(skill.agents), skill.updated && relativeTime(skill.updated)].filter(Boolean).join(" · ")}
      </span>
    </button>
  );
}

export function SkillsSettings() {
  const catalog = useQuery(skillsQuery);
  const { refresh, refreshing } = useRefresh(() => catalog.refetch(), catalog.isFetching);
  const [agent, setAgent] = useState("");
  const [project, setProject] = useState("");
  const [search, setSearch] = useState("");
  const [showPlugins, setShowPlugins] = useState(false);
  const [opened, setOpened] = useState<Skill>();
  const [dialog, setDialog] = useState<"new" | "install">();
  const skills = catalog.data?.skills ?? none;
  const sources = catalog.data?.sources ?? none;
  const matches = useMemo(() => matchSkills(skills, { agent, project, search }), [skills, agent, project, search]);
  const projects = new Map(skills.flatMap((skill) => skill.projectId ? [[skill.projectId, skill.project ?? ""] as const] : []));
  const current = opened && (skills.find((skill) => skill.path === opened.path) ?? opened);
  const personal = matches.filter((skill) => skill.kind === "home");
  const shared = matches.filter((skill) => skill.kind === "project");
  const plugins = matches.filter((skill) => skill.kind === "plugin");
  const narrowed = !!(search.trim() || agent || project);
  const pluginsOpen = showPlugins || !!search.trim();
  const rows = (list: Skill[]) => list.map((skill) => <SkillRow key={skill.path} skill={skill} onOpen={setOpened} />);

  return (
    <div data-skills-settings="" className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <RailPageSearchInput
          shortcut={false}
          value={search}
          onChange={setSearch}
          onClear={() => setSearch("")}
          placeholder={msg("Search skills")}
          ariaLabel={msg("Search skills")}
        />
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
        <span className="grow" />
        <Button id="install-from-link" variant="outline" size="sm" disabled={!catalog.data} onClick={() => setDialog("install")}>
          <Download />
          {msg("Install from link")}
        </Button>
        <Button id="new-skill" size="sm" disabled={!catalog.data} onClick={() => setDialog("new")}>
          <Plus />
          {msg("New skill")}
        </Button>
      </div>
      {catalog.error ? (
        <EmptyState
          icon={SkillsIcon}
          tone="alert"
          title={msg("Could not load skills")}
          description={msg(catalog.error.message)}
          action={msg("Retry")}
          onAction={() => void catalog.refetch()}
        />
      ) : !catalog.data ? (
        <SkeletonRows rows={8} detail trailing />
      ) : matches.length === 0 && narrowed ? (
        <EmptyState
          icon={SkillsIcon}
          title={msg("No matches")}
          action={msg("Clear filters")}
          onAction={() => {
            setSearch("");
            setAgent("");
            setProject("");
          }}
        />
      ) : (
        <>
          {(personal.length > 0 || !narrowed) && (
            <SettingsGroup title={msg("Personal")}>
              {personal.length > 0 ? rows(personal) : (
                <p className="px-2 py-3 text-xs text-muted-foreground">
                  {msg("No skills here yet")}
                </p>
              )}
            </SettingsGroup>
          )}
          {shared.length > 0 && <SettingsGroup title={msg("Projects")}>{rows(shared)}</SettingsGroup>}
          {plugins.length > 0 && (
            <SettingsGroup>
              <button
                type="button"
                aria-expanded={pluginsOpen}
                className="flex w-full cursor-pointer items-center gap-2 px-2 py-2.5 text-left text-ui font-medium outline-none hover:bg-accent focus-visible:bg-accent"
                onClick={() => setShowPlugins(!pluginsOpen)}
              >
                <ChevronRight className={"size-3.5 transition-transform" + (pluginsOpen ? " rotate-90" : "")} />
                <span className="flex-1">{msg("Built in and from plugins")}</span>
                <span className="text-xs font-normal tabular-nums text-muted-foreground">{plugins.length}</span>
              </button>
              {pluginsOpen && rows(plugins)}
            </SettingsGroup>
          )}
        </>
      )}
      <AgentAccess />
      {catalog.data && (
        <div className="flex items-center gap-1">
          <SourcesMenu sources={visibleSources(sources)} />
          <RailPageRefreshButton label={msg("Refresh")} busy={refreshing} onRefresh={() => void refresh()} />
        </div>
      )}
      {current && <SkillDialog key={current.path} skill={current} onClose={() => setOpened(undefined)} />}
      {dialog === "new" && <NewSkillDialog sources={sources} onClose={() => setDialog(undefined)} />}
      {dialog === "install" && <InstallSkillsDialog sources={sources} onClose={() => setDialog(undefined)} />}
    </div>
  );
}
