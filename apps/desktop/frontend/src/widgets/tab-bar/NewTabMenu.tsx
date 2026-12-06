import { msg } from "../../shared/i18n/use-translate";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Check,
  ChevronRight,
  File,
  FilePlus,
  FolderOpen,
  Globe,
  MessageSquare,
  Search,
  SquareTerminal,
  Zap,
} from "lucide-react";
import { api } from "../../shared/api/client";
import { formatKeys } from "../../app/platform";
import { getCommandShortcut } from "../../shared/commands/app-commands";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { Button } from "../../shared/ui/button";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  useDropdownMenuClose,
} from "../../shared/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import {
  isAntigravity,
  providerDisplayName,
  type Provider,
} from "../../entities/provider/model/types";
import { effortLabel, shortEffortLabel } from "../../entities/harness/model/types";
import {
  modelControls,
  useProviderModelsQuery,
} from "../../shared/api/query-client";
import {
  modelPickerModels,
  modelSearchMatches,
  modelSearchTerms,
} from "../native-chat/composer/model/model-picker";

export type NewChatOptions = {
  model?: string;
  effort?: string;
  serviceTier?: string;
  prompt?: string;
};

export type NewTabMenuActions = {
  agents: Provider[];
  repo: string;
  newChat: (agent?: string, options?: NewChatOptions) => void;
  newAgentTerminal?: (agent: Provider, options?: NewChatOptions) => void;
  newTerminal: () => void;
  newBrowser: (url?: string) => void;
  newMarkdown: () => void;
  openMarkdown: () => void;
  openFile: (path: string) => void;
  extra?: ReactNode;
};

export function looksLikeUrl(query: string) {
  const value = query.trim();
  return (
    /^(https?:\/\/|localhost(:\d+)?(\/|$)|127\.0\.0\.1(:\d+)?)/i.test(value) ||
    /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(value)
  );
}

export function matchAgents<T extends { id: string; name: string }>(
  agents: T[],
  query: string,
) {
  const q = query.trim().toLowerCase();
  if (!q) return agents;
  return agents.filter(
    (a) =>
      a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q),
  );
}

export function AgentLaunchSubmenu({
  agent,
  repo,
  open,
  initial,
  onPick,
  onLaunchChat,
  onLaunchTerminal,
}: {
  agent: Provider;
  repo: string;
  open: boolean;
  initial?: NewChatOptions;
  onPick?: (options: NewChatOptions) => void;
  onLaunchChat?: (options: NewChatOptions) => void;
  onLaunchTerminal?: (options: NewChatOptions) => void;
}) {
  const [search, setSearch] = useState("");
  const [selectedModel, setSelectedModel] = useState(initial?.model ?? (agent.model || ""));
  const [selectedEffort, setSelectedEffort] = useState(initial?.effort ?? (agent.effort || ""));
  const [selectedTier, setSelectedTier] = useState<string | undefined>(undefined);
  const [olderOpen, setOlderOpen] = useState(false);
  const [prompt, setPrompt] = useState("");

  const { data: catalog, isFetching } = useProviderModelsQuery(agent, open, repo);
  const controls = useMemo(
    () => modelControls(agent, catalog, selectedModel, selectedEffort),
    [agent, catalog, selectedModel, selectedEffort],
  );
  const activeModel = controls.model;
  const activeEffort = controls.effort ?? "";
  const activeTier = selectedTier ?? controls.defaultTier;
  const fastTier = controls.tiers.find((t) => t.id !== "default");

  const catalogModels = catalog?.models ?? [];
  const models = useMemo(
    () =>
      activeModel && !catalogModels.includes(activeModel)
        ? [activeModel, ...catalogModels]
        : catalogModels,
    [catalogModels, activeModel],
  );
  const { older, hidden } = useMemo(
    () => modelPickerModels(models, agent.kind, catalog),
    [models, agent.kind, catalog],
  );
  const terms = modelSearchTerms(search);
  const visibleModels = terms.length
    ? models.filter((id) => {
        const opt = catalog?.modelOptions?.[id];
        return modelSearchMatches(terms, [
          id,
          opt?.displayName ?? "",
          opt?.description ?? "",
        ]);
      })
    : [
        ...models.filter((id) => (!hidden.has(id) || id === activeModel) && !older.has(id)),
        ...(olderOpen ? models.filter((id) => older.has(id)) : []),
      ];

  const buildOptions = (): NewChatOptions => ({
    model: activeModel || undefined,
    effort: activeEffort || undefined,
    serviceTier: activeTier && activeTier !== "default" ? activeTier : undefined,
    prompt: prompt.trim() || undefined,
  });

  const displayName = providerDisplayName(agent.name);

  return (
    <div
      className="flex w-[22rem] max-w-[min(22rem,var(--radix-dropdown-menu-content-available-width),calc(100vw-16px))] flex-col"
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Search className="size-3.5 shrink-0 text-muted-foreground" />
        <input
          aria-label={msg("Search {{agent}} models…", { agent: displayName })}
          placeholder={msg("Search {{agent}} models…", { agent: displayName })}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
        />
      </div>
      <div className="max-h-52 overflow-y-auto scrollbar-sleek p-1">
        {isFetching && !visibleModels.length && (
          <div className="px-2.5 py-2 text-xs text-muted-foreground">
            {msg("Loading models…")}
          </div>
        )}
        {!isFetching && !visibleModels.length && (
          <div className="px-2.5 py-2 text-xs text-muted-foreground">
            {terms.length
              ? msg("No models match your search.")
              : msg("Default model")}
          </div>
        )}
        {visibleModels.map((id) => {
          const opt = catalog?.modelOptions?.[id];
          const current = id === activeModel;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSelectedModel(id);
                onPick?.({ ...buildOptions(), model: id, effort: undefined });
              }}
              className={
                "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] leading-4 transition-colors hover:bg-black/8 dark:hover:bg-white/14 " +
                (current ? "bg-black/6 dark:bg-white/10 font-medium" : "")
              }
            >
              <span className="min-w-0 flex-1 truncate">
                {opt?.displayName || id}
              </span>
              {current && <Check className="size-3.5 shrink-0 text-muted-foreground" />}
            </button>
          );
        })}
        {!terms.length && older.size > 0 && (
          <button
            type="button"
            onClick={() => setOlderOpen((v) => !v)}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] leading-4 text-muted-foreground transition-colors hover:bg-black/8 hover:text-foreground dark:hover:bg-white/14"
          >
            <span className="min-w-0 flex-1 truncate">
              {msg("Other models ({{count}})", { count: older.size })}
            </span>
            <ChevronRight
              className={
                "size-3.5 shrink-0 transition-transform " +
                (olderOpen ? "rotate-90" : "")
              }
            />
          </button>
        )}
      </div>
      {(controls.efforts.length > 0 || fastTier) && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border px-2.5 py-2">
          {controls.efforts.length > 0 && (
            <div className="flex flex-wrap items-center gap-1" role="radiogroup" aria-label={msg("Reasoning effort")}>
              {controls.efforts.map(({ reasoningEffort }) => {
                const selected = reasoningEffort === activeEffort;
                return (
                  <button
                    key={reasoningEffort}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={effortLabel(reasoningEffort)}
                    onClick={() => {
                      setSelectedEffort(reasoningEffort);
                      onPick?.({ ...buildOptions(), effort: reasoningEffort });
                    }}
                    className={
                      "rounded-md px-2 py-1 text-xs transition-colors " +
                      (selected
                        ? "bg-accent text-accent-foreground font-medium"
                        : "text-muted-foreground hover:bg-black/6 hover:text-foreground dark:hover:bg-white/10")
                    }
                  >
                    {shortEffortLabel(reasoningEffort)}
                  </button>
                );
              })}
            </div>
          )}
          {fastTier && !onPick && (
            <button
              type="button"
              aria-pressed={activeTier === fastTier.id}
              onClick={() =>
                setSelectedTier(activeTier === fastTier.id ? "default" : fastTier.id)
              }
              className={
                "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors " +
                (activeTier === fastTier.id
                  ? "border-foreground/30 bg-accent text-accent-foreground font-medium"
                  : "border-border text-muted-foreground hover:text-foreground")
              }
            >
              <Zap className="size-3" />
              <span>{msg(fastTier.name)}</span>
            </button>
          )}
        </div>
      )}
      {!onPick && (
      <div className="border-t border-border p-2">
        <textarea
          rows={2}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (event.metaKey || event.ctrlKey) onLaunchTerminal?.(buildOptions());
              else onLaunchChat?.(buildOptions());
            }
          }}
          placeholder={msg("Add prompt (optional): / for skills, @ for files")}
          className="w-full resize-none rounded-md border border-border bg-background/60 px-2.5 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-ring"
        />
        <div className="mt-2 flex min-w-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-w-0 flex-1 justify-between gap-1.5 px-2.5 text-xs"
            onClick={() => onLaunchTerminal?.(buildOptions())}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <SquareTerminal className="size-3.5 shrink-0" />
              <span className="truncate">{msg("Start terminal")}</span>
            </span>
            <kbd className="shrink-0 text-[11px] opacity-70">{formatKeys(["mod"])}↩</kbd>
          </Button>
          <Button
            type="button"
            size="sm"
            className="min-w-0 flex-1 justify-between gap-1.5 px-2.5 text-xs"
            onClick={() => onLaunchChat?.(buildOptions())}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <MessageSquare className="size-3.5 shrink-0" />
              <span className="truncate">{msg("Start chat")}</span>
            </span>
            <kbd className="shrink-0 text-[11px] opacity-80">↵</kbd>
          </Button>
        </div>
      </div>
      )}
    </div>
  );
}

function AgentProviderRow({
  agent,
  repo,
  onLaunchChat,
  onLaunchTerminal,
}: {
  agent: Provider;
  repo: string;
  onLaunchChat: (options?: NewChatOptions) => void;
  onLaunchTerminal: (options?: NewChatOptions) => void;
}) {
  const [subOpen, setSubOpen] = useState(false);
  const displayName = providerDisplayName(agent.name);
  return (
    <div
      data-slot="agent-launch-row"
      className="group/launch-row flex min-h-9 items-stretch rounded-[7px] transition-colors has-[[data-highlighted]]:bg-accent has-[[data-highlighted]]:text-accent-foreground has-[[data-state=open]]:bg-accent has-[[data-state=open]]:text-accent-foreground"
    >
      <DropdownMenuItem
        variant="launch"
        className="min-w-0 flex-1 rounded-r-none px-2 py-1.5 focus:bg-transparent dark:focus:bg-transparent"
        onSelect={() => onLaunchChat()}
      >
        <AgentIcon agent={isAntigravity(agent) ? "antigravity" : agent.id} />
        <span className="min-w-0 flex-1 truncate">{agent.name}</span>
        {!agent.ready && (
          <span className="shrink-0 text-xs font-normal text-muted-foreground">
            {msg("Setup required")}
          </span>
        )}
      </DropdownMenuItem>
      <DropdownMenuSub open={subOpen} onOpenChange={setSubOpen}>
        <DropdownMenuSubTrigger
          variant="launch-row"
          hideChevron
          aria-label={msg("Choose {{agent}} model", { agent: displayName })}
          className="flex w-9 shrink-0 items-center justify-center rounded-l-none rounded-r-[7px] border-l border-menu-separator px-0 py-0 text-muted-foreground focus:bg-black/6 focus:text-foreground data-[state=open]:bg-black/6 data-[state=open]:text-foreground dark:focus:bg-white/10 dark:data-[state=open]:bg-white/10"
        >
          <ChevronRight className="size-3.5 shrink-0 opacity-75 transition-opacity group-hover/launch-row:opacity-100" />
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent
          variant="picker"
          sideOffset={6}
          alignOffset={-4}
          collisionPadding={8}
          avoidCollisions
          className="p-0"
        >
          <AgentLaunchSubmenu
            agent={agent}
            repo={repo}
            open={subOpen}
            onLaunchChat={onLaunchChat}
            onLaunchTerminal={onLaunchTerminal}
          />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </div>
  );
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
  const run = (action: () => void) => {
    action();
    close?.();
  };
  const agentItems = agents.map((agent) => (
    <AgentProviderRow
      key={agent.id}
      agent={agent}
      repo={props.repo}
      onLaunchChat={(options) => run(() => props.newChat(agent.id, options))}
      onLaunchTerminal={(options) =>
        run(() =>
          props.newAgentTerminal
            ? props.newAgentTerminal(agent, options)
            : props.newTerminal(),
        )
      }
    />
  ));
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
