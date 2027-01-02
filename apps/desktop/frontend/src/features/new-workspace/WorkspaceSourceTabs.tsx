import { msg } from "../../shared/i18n/use-translate";
import {
  CaseSensitive,
  GitBranch,
  Github,
  Gitlab,
  Sparkles,
} from "lucide-react";
import { JiraIcon } from "../../pages/settings/ui/integrations/JiraIcon";
import { Tabs, TabsList, TabsTrigger } from "../../shared/ui/tabs";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "../../shared/ui/tooltip";

const labels: Record<string, string> = {
  Smart: "Auto",
  Branch: "Branch",
  Name: "Name",
};

const icons = {
  Smart: Sparkles,
  GitHub: Github,
  GitLab: Gitlab,
  Jira: JiraIcon,
  Branch: GitBranch,
  Name: CaseSensitive,
};

export function WorkspaceSourceTabs({
  sources,
  active,
  change,
}: {
  sources: string[];
  active: string;
  change: (source: string) => void;
}) {
  return (
    <div className="scrollbar-none flex min-w-0 items-center gap-2 overflow-x-auto overflow-y-hidden">
      <Tabs
        value={active}
        onValueChange={change}
        className="min-w-0 flex-1 gap-0"
      >
        <TabsList
          aria-label={msg("Create from")}
          variant="line"
          size="sm"
          className="justify-start"
        >
          {sources.map((source) => {
            const Icon = icons[source as keyof typeof icons];
            const label = labels[source] ? msg(labels[source]) : source;
            return (
              <Tooltip key={source}>
                <TabsTrigger
                  asChild
                  value={source}
                  aria-label={label}
                  className="flex-none gap-1.5"
                >
                  <TooltipTrigger>
                    <Icon className="size-3.5" />
                    {source === active && <span className="text-xs">{label}</span>}
                  </TooltipTrigger>
                </TabsTrigger>
                <TooltipContent side="top" sideOffset={4}>
                  {label}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </TabsList>
      </Tabs>
    </div>
  );
}
