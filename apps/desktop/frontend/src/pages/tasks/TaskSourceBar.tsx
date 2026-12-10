import { Github, Gitlab } from "lucide-react";
import { cn } from "@/lib/utils";
import { msg } from "../../shared/i18n/use-translate";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { JiraIcon } from "../settings/ui/integrations/JiraIcon";

function ProviderIcon({ provider }: { provider: string }) {
  if (provider === "GitHub") return <Github className="size-3.5" />;
  if (provider === "GitLab") return <Gitlab className="size-3.5" />;
  if (provider === "Jira") return <JiraIcon className="size-3.5" />;
  return <span className="text-[11px] font-medium">{provider}</span>;
}

export function TaskSourceBar({
  providers,
  activeProvider,
  onSelect,
}: {
  providers: readonly string[];
  activeProvider: string;
  onSelect: (provider: string) => void;
}) {
  if (providers.length <= 1) return null;
  return (
    <div
      role="group"
      aria-label={msg("Task sources")}
      className="flex shrink-0 items-center rounded-md border border-border p-0.5"
    >
      {providers.map((src) => {
        const active = activeProvider === src;
        return (
          <Tooltip key={src}>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-task-source={src.toLowerCase()}
                aria-label={src}
                aria-pressed={active}
                onClick={() => onSelect(src)}
                className={cn(
                  "flex size-6 items-center justify-center rounded-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                <ProviderIcon provider={src} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {src}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
