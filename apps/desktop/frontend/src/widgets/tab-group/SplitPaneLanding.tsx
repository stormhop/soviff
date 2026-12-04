import { useEffect, useState } from "react";
import { ChevronDown, File, FilePlus, FolderOpen, Globe, Plus, RotateCcw, SquareTerminal, X } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../../shared/ui/command";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { api } from "../../shared/api/client";
import { formatKeys } from "../../app/platform";
import { getCommandShortcut } from "../../shared/commands/app-commands";
import { useSettingsStore } from "../../entities/settings/model/settings-store";

type LandingActions = {
  agents: { id: string; name: string }[];
  newChat: (agent?: string) => void;
  run: (command: string) => void;
  newWorkspace?: () => void;
  closePane?: () => void;
  filesOnly?: false;
};
type Props = (LandingActions | { filesOnly: true; dismiss: () => void }) & {
  path: string;
  openFile: (path: string) => void;
};

export function SplitPaneLanding(props: Props) {
  const { path, openFile, filesOnly } = props;
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [chooseAgent, setChooseAgent] = useState(false);

  const provider = useSettingsStore(s => s.settings.provider);
  useEffect(() => {
    if (!filesOnly && !query.trim()) return;
    let live = true;
    setError("");
    api<string[]>("project/files", { repo: path, path: query.trim() }).then(paths => {
      if (live) setFiles(paths.slice(0, 40));
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [path, filesOnly, query]);
  const actions = filesOnly ? [] : [
    { label: "Terminal", icon: SquareTerminal, command: "workspace-terminal", select: () => props.run("terminal") },
    { label: "Browser", icon: Globe, command: "workspace-browser", select: () => props.run("browser") },
    { label: "Markdown", icon: FilePlus, command: "workspace-markdown", select: () => props.run("markdown") },
    { label: "Open file…", icon: FolderOpen, command: "quick-open", select: () => props.run("quick-open") },
    { label: "New tab", icon: Plus, command: "tab-create", select: () => props.run("create") },
    { label: "Reopen closed tab", icon: RotateCcw, command: "tab-reopen", select: () => props.run("reopen") },
    ...(props.newWorkspace ? [{ label: "New workspace", icon: Plus, command: "new-workspace", select: props.newWorkspace }] : []),
  ];
  return <div className={filesOnly ? "workspace-file-picker" : "workspace-landing"} role={filesOnly ? "dialog" : undefined} aria-label={filesOnly ? "Open file" : undefined}>
    {!filesOnly && props.closePane && <button className="landing-close" aria-label="Close split pane" onClick={props.closePane}><X size={12}/></button>}
    <Command density="card" label="Search agents and files" loop className="h-auto max-w-[380px]" onKeyDown={event => {
      if (event.key === "Escape" && filesOnly) props.dismiss();
    }}>
      <CommandInput autoFocus={filesOnly} value={query} onValueChange={setQuery} placeholder={filesOnly ? "Search files" : "Search agents and files"} />
      <CommandList>
        <CommandEmpty>{error || "No matches"}</CommandEmpty>
        {!filesOnly && <CommandGroup>
          {!query && <CommandItem selection="palette" onSelect={() => props.newChat()}>
            <AgentIcon agent={provider} /><span className="min-w-0 truncate">New chat</span>
            {props.agents.length > 0 && <DropdownMenu open={chooseAgent} onOpenChange={setChooseAgent}>
              <DropdownMenuTrigger asChild><button type="button" className="-ml-1 grid size-6 place-items-center rounded text-muted-foreground hover:bg-foreground/10" aria-label="Choose chat agent" onClick={event => event.stopPropagation()}><ChevronDown size={14} /></button></DropdownMenuTrigger>
              <DropdownMenuContent align="start" sideOffset={6} onClick={event => event.stopPropagation()}>
                {props.agents.map(agent => <DropdownMenuItem key={agent.id} onSelect={() => props.newChat(agent.id)}><AgentIcon agent={agent.id} />{agent.name}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>}
          </CommandItem>}
          {query && props.agents.map(agent => <CommandItem key={agent.id} selection="palette" onSelect={() => props.newChat(agent.id)}><AgentIcon agent={agent.id} />{agent.name}</CommandItem>)}
          {actions.map(action => <CommandItem key={action.command} value={action.label} selection="palette" onSelect={action.select}>
            <action.icon className="text-muted-foreground" /><span className="min-w-0 flex-1 truncate">{action.label}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{formatKeys(getCommandShortcut(action.command) ?? [])}</span>
          </CommandItem>)}
        </CommandGroup>}
        {(query || filesOnly) && <CommandGroup>{files.map(file => <CommandItem key={file} value={file} selection="palette" onSelect={() => openFile(file)}>
          <File className="text-muted-foreground" /><span className="truncate">{file}</span>
        </CommandItem>)}</CommandGroup>}
      </CommandList>
    </Command>
  </div>;
}
