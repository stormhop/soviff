import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { File, FilePlus, FolderOpen, Globe, SquareTerminal } from "lucide-react";
import { api } from "../../shared/api/client";
import { formatKeys } from "../../app/platform";
import { getCommandShortcut } from "../../shared/commands/app-commands";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { DropdownMenuItem, DropdownMenuSeparator, useDropdownMenuClose } from "../../shared/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { isAntigravity, type Provider } from "../../entities/provider/model/types";

export type NewTabMenuActions = {
  agents: Provider[];
  repo: string;
  newChat: (agent?: string) => void;
  newTerminal: () => void;
  newBrowser: (url?: string) => void;
  newMarkdown: () => void;
  openMarkdown: () => void;
  openFile: (path: string) => void;
  extra?: ReactNode;
};

export function looksLikeUrl(query: string) {
  const value = query.trim();
  return /^(https?:\/\/|localhost(:\d+)?(\/|$)|127\.0\.0\.1(:\d+)?)/i.test(value) || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(value);
}

export function matchAgents<T extends { id: string; name: string }>(agents: T[], query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return agents;
  return agents.filter((a) => a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q));
}

export function NewTabMenu(props: NewTabMenuActions) {
  const close = useDropdownMenuClose();
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  useEffect(() => {
    const q = query.trim();
    if (!q || looksLikeUrl(q)) {
      setFiles([]);
      return;
    }
    let live = true;
    api<string[]>("project/files", { repo: props.repo, path: q })
      .then((paths) => live && setFiles(paths.slice(0, 8)))
      .catch(() => live && setFiles([]));
    return () => {
      live = false;
    };
  }, [props.repo, query]);
  const agents = useMemo(() => matchAgents(props.agents, query), [props.agents, query]);
  const agentItems = agents.map((agent) => (
    <DropdownMenuItem key={agent.id} onSelect={() => props.newChat(agent.id)}>
      <AgentIcon agent={isAntigravity(agent) ? "antigravity" : agent.id} />
      <span className="min-w-0 flex-1 truncate">{agent.name}</span>
    </DropdownMenuItem>
  ));
  const run = (action: () => void) => {
    action();
    close?.();
  };
  const icons = [
    { id: "terminal", label: msg("New Terminal"), icon: SquareTerminal, command: "workspace-terminal", run: props.newTerminal },
    { id: "browser", label: msg("New Browser Tab"), icon: Globe, command: "workspace-browser", run: () => props.newBrowser() },
    { id: "markdown", label: msg("New Markdown"), icon: FilePlus, command: "workspace-markdown", run: props.newMarkdown },
    { id: "open", label: msg("Open Markdown..."), icon: FolderOpen, command: "quick-open", run: props.openMarkdown },
  ];
  const submit = () => {
    const q = query.trim();
    if (!q) return;
    if (looksLikeUrl(q)) run(() => props.newBrowser(/^https?:\/\//i.test(q) ? q : "http://" + q));
    else if (agents[0]) run(() => props.newChat(agents[0].id));
    else if (files[0]) run(() => props.openFile(files[0]));
  };
  return (
    <div className="w-[19rem]">
      <div className="tab-entry-omnibox relative -mx-1 -mt-1 flex items-center border-b border-border px-3 text-xs text-foreground">
        <input
          autoFocus
          aria-label={msg("Search open tabs, history, files, URLs, agents")}
          placeholder={msg("Search files, URLs, agents…")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") {
              event.preventDefault();
              submit();
            }
            if (event.key === "Escape") close?.();
          }}
          className="h-9 w-full border-0 bg-transparent px-0 text-xs text-foreground outline-none placeholder:text-muted-foreground"
        />
      </div>
      {query.trim() ? (
        <div className="pt-1">
          {looksLikeUrl(query) && (
            <DropdownMenuItem onSelect={() => props.newBrowser(/^https?:\/\//i.test(query.trim()) ? query.trim() : "http://" + query.trim())}>
              <Globe />
              <span className="min-w-0 flex-1 truncate">{msg("Open ")}{query.trim()}</span>
            </DropdownMenuItem>
          )}
          {agentItems}
          {files.map((file) => (
            <DropdownMenuItem key={file} onSelect={() => props.openFile(file)}>
              <File className="text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{file}</span>
            </DropdownMenuItem>
          ))}
          {!agents.length && !files.length && !looksLikeUrl(query) && <div className="px-2 py-1.5 text-xs text-muted-foreground">{msg("No matches")}</div>}
        </div>
      ) : (
        <>
          <div role="group" aria-label={msg("New tab actions")} className="flex items-center gap-0.5 px-1 pt-1.5 pb-1">
            {icons.map((item) => {
              const keys = formatKeys(getCommandShortcut(item.command) ?? []);
              return (
                <Tooltip key={item.id}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={item.label}
                      className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-none"
                      onClick={() => run(item.run)}
                    >
                      <item.icon className="size-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" sideOffset={6}>
                    {item.label}
                    {keys ? <span className="ml-1.5 text-muted-foreground">{keys}</span> : null}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
          {props.agents.length > 0 && <DropdownMenuSeparator />}
          {agentItems}
          {props.extra}
        </>
      )}
    </div>
  );
}
