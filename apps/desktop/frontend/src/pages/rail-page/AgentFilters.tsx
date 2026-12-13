import { ChevronDown, Folder, Search, X } from "lucide-react";
import { useFindInput } from "../../shared/ui/use-find-input";
import { msg } from "../../shared/i18n/use-translate";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";
import type { Project } from "../../entities/workspace/model/generated-workspace";

export const sources = ["All", "Opened", "Closed", "From disk"] as const;
export type Source = (typeof sources)[number];

type Props = {
  source: Source;
  counts: Record<Source, number>;
  onSource: (source: Source) => void;
  scope: string;
  onScope: (scope: string) => void;
  projects: Project[];
  current: boolean;
  children: React.ReactNode;
};

export function AgentFilters({
  source,
  counts,
  onSource,
  scope,
  onScope,
  projects,
  current,
  children,
}: Props) {
  const scopes = [
    { id: "all", label: msg("All projects") },
    ...(current
      ? [
          { id: "workspace", label: msg("Current workspace") },
          { id: "project", label: msg("Current project") },
        ]
      : []),
    ...projects.map((project) => ({
      id: "project:" + project.id,
      label: project.displayName,
    })),
  ];
  return (
    <div className="agents-filters">
      <div className="agents-sources">
        {sources.map((value) => (
          <button
            key={value}
            aria-pressed={source === value}
            onClick={() => onSource(value)}
          >
            {msg(value)} <small>{counts[value]}</small>
          </button>
        ))}
      </div>
      <div className="agents-controls">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button aria-label={msg("Session scope")}>
              <Folder size={13} />
              <span className="truncate">
                {scopes.find((item) => item.id === scope)?.label}
              </span>
              <ChevronDown size={12} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-w-80">
            <DropdownMenuRadioGroup value={scope} onValueChange={onScope}>
              {scopes.map((item) => (
                <DropdownMenuRadioItem key={item.id} value={item.id}>
                  <span className="truncate">{item.label}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {children}
      </div>
    </div>
  );
}

export function SessionSearch({
  input,
  onInput,
  onNavigate,
}: {
  input: string;
  onInput: (input: string) => void;
  onNavigate: (key: string) => void;
}) {
  const ref = useFindInput();
  return (
    <label className="agents-search">
      <Search size={14} />
      <input
        ref={ref}
        type="search"
        aria-label={msg("Search sessions")}
        placeholder={msg("Search sessions")}
        value={input}
        onChange={(event) => onInput(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
            event.preventDefault();
            onNavigate(event.key);
          }
          if (event.key === "Escape") {
            event.stopPropagation();
            onInput("");
          }
        }}
      />
      {input && (
        <button
          aria-label={msg("Clear session search")}
          onClick={() => onInput("")}
        >
          <X size={12} />
        </button>
      )}
      {!input && <kbd>⌘F</kbd>}
    </label>
  );
}
