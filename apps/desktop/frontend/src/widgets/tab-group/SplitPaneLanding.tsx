import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, File, FilePlus, FolderOpen, MessageSquarePlus, Plus, RotateCcw, SquareTerminal, X } from "lucide-react";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../../shared/ui/command";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../shared/ui/dropdown-menu";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { api } from "../../shared/api/client";
import { formatKeys } from "../../app/platform";
import { getCommandShortcut } from "../../shared/commands/app-commands";

const agentIcon = (agent: { id: string; name: string }) => agent.name.toLowerCase().includes("antigravity") ? "antigravity" : agent.id;

type LandingActions = {
  agent: string;
  agents: { id: string; name: string }[];
  newChat: (agent?: string) => void;
  run: (command: string) => void;
  closePane?: () => void;
  focused: boolean;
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
  const inputRef = useRef<HTMLInputElement>(null);
  const focused = !filesOnly && props.focused;
  const agent = filesOnly ? undefined : props.agents.find(item => item.id === props.agent);

  useEffect(() => {
    if (!filesOnly && !query.trim()) {
      setFiles([]);
      return;
    }
    let live = true;
    setError("");
    api<string[]>("project/files", { repo: path, path: query.trim() }).then(paths => {
      if (live) setFiles(paths.slice(0, 40));
    }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [path, filesOnly, query]);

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
      inputRef.current?.focus();
    }

    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [focused]);

  const actions = filesOnly ? [] : [
    { label: msg("Terminal"), icon: SquareTerminal, command: "workspace-terminal", select: () => props.run("terminal") },
    { label: msg("Markdown"), icon: FilePlus, command: "workspace-markdown", select: () => props.run("markdown") },
    { label: msg("Open file…"), icon: FolderOpen, command: "quick-open", select: () => props.run("quick-open") },
    { label: msg("New tab"), icon: Plus, command: "tab-create", select: () => props.run("create") },
    { label: msg("Reopen closed tab"), icon: RotateCcw, command: "tab-reopen", select: () => props.run("reopen") },
  ];

  return (
    <div
      className={filesOnly ? "workspace-file-picker" : "workspace-landing"}
      role={filesOnly ? "dialog" : undefined}
      aria-label={filesOnly ? msg("Open file") : undefined}
    >
      <Command
        surface={filesOnly ? "default" : "inline"}
        label={msg("Search agents and files")}
        loop
        className="pane-choices h-auto max-h-full max-w-[340px]"
        onKeyDown={event => {
          if (event.key !== "Escape" || chooseAgent) return;
          if (filesOnly) props.dismiss();
          else if (query) {
            event.preventDefault();
            setQuery("");
            setError("");
          }
        }}
      >
        <CommandInput
          ref={inputRef}
          autoFocus={filesOnly || focused}
          value={query}
          onValueChange={setQuery}
          placeholder={filesOnly ? msg("Search files") : msg("Search agents and files")}
          wrapperClassName="mb-2 shrink-0 rounded-panel border-0 bg-card px-2.5 focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring"
          className="h-8 text-ui"
        />
        <CommandList className="min-h-0 p-0">
          <CommandEmpty className="p-3 text-xs">{error || msg("No matches")}</CommandEmpty>
          {!filesOnly && <CommandGroup className="p-0">
            {!query && <CommandItem onSelect={() => props.newChat()}>
              <MessageSquarePlus className="text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{msg("New chat")}</span>
              {props.agents.length > 1 && <DropdownMenu open={chooseAgent} onOpenChange={setChooseAgent}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex h-6 max-w-1/2 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    aria-label={msg("Choose chat agent") + (agent ? ": " + agent.name : "")}
                    onClick={event => event.stopPropagation()}
                  >
                    {agent && <>
                      <AgentIcon agent={agentIcon(agent)} className="size-3.5" />
                      <span className="truncate">{agent.name}</span>
                    </>}
                    <ChevronDown className="size-3.5" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={6} density="compact" onClick={event => event.stopPropagation()}>
                  {props.agents.map(item => (
                    <DropdownMenuItem key={item.id} onSelect={() => props.newChat(item.id)}>
                      <AgentIcon agent={agentIcon(item)} />
                      {item.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>}
            </CommandItem>}
            {query && props.agents.map(item => (
              <CommandItem key={item.id} onSelect={() => props.newChat(item.id)}>
                <AgentIcon agent={agentIcon(item)} />
                <span className="truncate">{item.name}</span>
              </CommandItem>
            ))}
            {actions.map(action => (
              <CommandItem key={action.command} value={action.label} onSelect={action.select}>
                <action.icon className="text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{action.label}</span>
                <span className="truncate text-2xs tabular-nums text-muted-foreground">{formatKeys(getCommandShortcut(action.command) ?? [])}</span>
              </CommandItem>
            ))}
          </CommandGroup>}
          {(query || filesOnly) && files.length > 0 && <CommandGroup className="p-0">
            {files.map(file => (
              <CommandItem key={file} value={file} onSelect={() => openFile(file)}>
                <File className="text-muted-foreground" />
                <span className="min-w-0 truncate">{file}</span>
              </CommandItem>
            ))}
          </CommandGroup>}
          {!filesOnly && props.closePane && (
            <button type="button" className="landing-close" onClick={props.closePane}>
              <X size={15} />
              <span className="truncate">{msg("Close split pane")}</span>
            </button>
          )}
        </CommandList>
      </Command>
    </div>
  );
}
