import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Columns3, Folder, Layers, ListTree } from "lucide-react";
import { msg } from "../../../shared/i18n/use-translate";
import { JiraIcon } from "../../settings/ui/integrations/JiraIcon";
import { ScopeList, ScopePicker, type ScopeGroup } from "../ScopePicker";
import { jiraApi } from "./api";
import { matchProjects } from "./jira-scope";
import type { JiraProject } from "./types";

export type JiraBoardChoice = { id: number; name: string };

const shownProjects = 60;
const iconClass = "size-3.5 shrink-0 text-muted-foreground";

function useBoardChoices(siteId: string, enabled: boolean, onSelect: (board: JiraBoardChoice) => void) {
  const [query, setQuery] = useState("");
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const boards = useQuery({
    queryKey: ["jira-boards", siteId, settled],
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) => jiraApi.boards(siteId, settled, signal),
    placeholderData: (previous, old) => (old?.queryKey[1] === siteId ? previous : undefined),
  });
  const text = query.trim().toLowerCase();
  const found = (boards.data ?? []).filter((board) => board.name.toLowerCase().includes(text));
  const pending = boards.isFetching || query.trim() !== settled;
  const groups: ScopeGroup[] = [
    {
      id: "boards",
      options: found.map((board) => ({ value: String(board.id), label: board.name, icon: <Columns3 className={iconClass} /> })),
      note: found.length ? undefined : boards.error ? msg("Boards are unavailable") : pending ? msg("Loading…") : msg("No boards found"),
    },
    { id: "none", options: [{ value: "0", label: msg("Without a board: by status"), icon: <ListTree className={iconClass} />, quiet: true }] },
  ];
  return {
    placeholder: msg("Search boards"),
    query,
    onQueryChange: setQuery,
    groups,
    onSelect: (value: string) => onSelect({ id: Number(value), name: found.find((board) => String(board.id) === value)?.name ?? "" }),
  };
}

export function JiraBoardPicker({ siteId, board, onSelect }: {
  siteId: string;
  board: JiraBoardChoice | null;
  onSelect: (board: JiraBoardChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const choices = useBoardChoices(siteId, open, onSelect);
  return (
    <ScopePicker
      {...choices}
      name={msg("Jira board")}
      label={board?.id ? board.name : msg("Without a board")}
      icon={board?.id ? <Columns3 className="size-3.5" /> : <ListTree className="size-3.5" />}
      selected={board ? String(board.id) : undefined}
      onOpenChange={setOpen}
    />
  );
}

export function JiraProjectPicker({ projects, projectKey, onSelect }: {
  projects: readonly JiraProject[];
  projectKey: string;
  onSelect: (key: string) => void;
}) {
  const [query, setQuery] = useState("");
  const all = msg("All Jira projects");
  const project = projects.find((item) => item.key === projectKey);
  const found = matchProjects(projects, query);
  return (
    <ScopePicker
      name={msg("Jira project")}
      label={project ? project.key + " · " + project.name : projectKey || all}
      icon={projectKey ? <Folder className="size-3.5" /> : <Layers className="size-3.5" />}
      placeholder={msg("Filter projects…")}
      query={query}
      onQueryChange={setQuery}
      selected={projectKey ? "project:" + projectKey : "all"}
      onSelect={(value) => onSelect(value === "all" ? "" : value.slice("project:".length))}
      groups={[
        { id: "all", options: query.trim() ? [] : [{ value: "all", label: all, icon: <Layers className={iconClass} /> }] },
        {
          id: "projects",
          options: found.slice(0, shownProjects).map((item) => ({
            value: "project:" + item.key,
            label: item.name,
            icon: <span className="w-14 shrink-0 truncate font-mono text-2xs text-muted-foreground">{item.key}</span>,
          })),
          note: !found.length
            ? msg("No projects found")
            : found.length > shownProjects ? msg("Type to find the other {{count}}", { count: found.length - shownProjects }) : undefined,
        },
      ]}
    />
  );
}

export function JiraBoardStart({ siteId, onSelect }: { siteId: string; onSelect: (board: JiraBoardChoice) => void }) {
  const choices = useBoardChoices(siteId, true, onSelect);
  return (
    <div className="jira-start">
      <JiraIcon className="size-7 text-muted-foreground" />
      <h2>{msg("Choose your Jira board")}</h2>
      <p>{msg("Soviff will open it here next time. You can switch boards in the header.")}</p>
      <div className="jira-start-list"><ScopeList {...choices} autoFocus /></div>
    </div>
  );
}
