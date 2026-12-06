import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, File, FilePlus, FolderOpen, Globe, Plus, RotateCcw, SquareTerminal, X } from "lucide-react";
import { WelcomeHome } from "../../pages/welcome/ui/WelcomeHome";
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
  focused: boolean;
  showWelcome: boolean;
  showActions?: boolean;
  onShowActionsChange?: (show: boolean) => void;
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
  const [localShowActions, setLocalShowActions] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const welcome = !filesOnly && props.showWelcome;
  const focused = !filesOnly && props.focused;
  const showActions = !filesOnly && props.showActions !== undefined ? props.showActions : localShowActions;
  const setShowActions = (next: boolean) => {
    if (!filesOnly && props.onShowActionsChange) props.onShowActionsChange(next);
    else setLocalShowActions(next);
  };
  const showingWelcome = welcome && !showActions;

  const provider = useSettingsStore(s => s.settings.provider);
  useEffect(() => {
    if (showingWelcome || (!filesOnly && !query.trim())) return;
    let live = true;
    setError("");
    api<string[]>("project/files", { repo: path, path: query.trim() }).then(paths => {
      if (live) setFiles(paths.slice(0, 40));
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [path, filesOnly, query, showingWelcome]);

  useEffect(() => {
    if (!focused) return;
    function focusSearch(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.key !== "/" ||
        (event.target as HTMLElement)?.closest(
          "input,textarea,[contenteditable=true],[role=dialog],[role=menu]",
        )
      ) return;
      event.preventDefault();
      if (showingWelcome) setShowActions(true);
      else inputRef.current?.focus();
    }

    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [focused, showingWelcome]);

  function dismissActions() {
    setQuery("");
    setFiles([]);
    setError("");
    setShowActions(false);
  }

  if (showingWelcome) return <WelcomeHome onQuickActions={() => setShowActions(true)} />;

  const actions = filesOnly ? [] : [
    { label: msg("Terminal"), icon: SquareTerminal, command: "workspace-terminal", select: () => props.run("terminal") },
    { label: msg("Browser"), icon: Globe, command: "workspace-browser", select: () => props.run("browser") },
    { label: msg("Markdown"), icon: FilePlus, command: "workspace-markdown", select: () => props.run("markdown") },
    { label: msg("Open file…"), icon: FolderOpen, command: "quick-open", select: () => props.run("quick-open") },
    { label: msg("New tab"), icon: Plus, command: "tab-create", select: () => props.run("create") },
    { label: msg("Reopen closed tab"), icon: RotateCcw, command: "tab-reopen", select: () => props.run("reopen") },
    ...(props.newWorkspace ? [{ label: msg("New workspace"), icon: Plus, command: "new-workspace", select: props.newWorkspace }] : []),
  ];
  return <div className={filesOnly ? "workspace-file-picker" : "workspace-landing"} role={filesOnly ? "dialog" : undefined} aria-label={filesOnly ? msg("Open file") : undefined}>
    {!filesOnly && props.closePane && <button className="landing-close" aria-label={msg("Close split pane")} onClick={props.closePane}><X size={12}/></button>}
    {welcome && <button className="landing-close" aria-label={msg("Back to welcome")} onClick={dismissActions}><X size={12}/></button>}
    <Command density="card" label={msg("Search agents and files")} loop className="h-auto max-w-[380px]" onKeyDown={event => {
      if (event.key !== "Escape" || chooseAgent) return;
      if (filesOnly) props.dismiss();
      else if (welcome) dismissActions();
    }}>
      <CommandInput ref={inputRef} autoFocus={filesOnly || welcome} value={query} onValueChange={setQuery} placeholder={filesOnly ? msg("Search files") : msg("Search agents and files")} />
      <CommandList>
        <CommandEmpty>{error || msg("No matches")}</CommandEmpty>
        {!filesOnly && <CommandGroup>
          {!query && <CommandItem selection="palette" onSelect={() => props.newChat()}>
            <AgentIcon agent={provider} /><span className="min-w-0 truncate">{msg("New chat")}</span>
            {props.agents.length > 0 && <DropdownMenu open={chooseAgent} onOpenChange={setChooseAgent}>
              <DropdownMenuTrigger asChild><button type="button" className="-ml-1 grid size-6 place-items-center rounded text-muted-foreground hover:bg-foreground/10" aria-label={msg("Choose chat agent")} onClick={event => event.stopPropagation()}><ChevronDown size={14} /></button></DropdownMenuTrigger>
              <DropdownMenuContent align="start" sideOffset={6} onClick={event => event.stopPropagation()}>
                {props.agents.map(agent => <DropdownMenuItem key={agent.id} onSelect={() => props.newChat(agent.id)}><AgentIcon agent={agent.name.toLowerCase().includes("antigravity") ? "antigravity" : agent.id} />{agent.name}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>}
          </CommandItem>}
          {query && props.agents.map(agent => <CommandItem key={agent.id} selection="palette" onSelect={() => props.newChat(agent.id)}><AgentIcon agent={agent.name.toLowerCase().includes("antigravity") ? "antigravity" : agent.id} />{agent.name}</CommandItem>)}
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
