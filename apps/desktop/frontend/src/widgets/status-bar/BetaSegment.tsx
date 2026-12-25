import { Bug, ScrollText } from "lucide-react";
import { displayVersion, isBetaVersion, useAppUpdateStore } from "../../features/app-update/update-store";
import { setWhatsNewOpen } from "../../features/app-update/whats-new";
import { msg } from "../../shared/i18n/use-translate";
import { problemReportUrl } from "../../shared/lib/problem-report";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../shared/ui/dropdown-menu";

export function BetaSegment() {
  const info = useAppUpdateStore((s) => s.appInfo);
  const version = displayVersion(info?.version);
  if (!info || !isBetaVersion(version)) return null;
  const label = msg("Beta version {{version}}", { version });
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="inline-flex h-[18px] shrink-0 cursor-pointer items-center rounded-full bg-foreground/[0.06] px-1.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground data-[state=open]:bg-foreground/10"
        >
          Beta
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" sideOffset={8} className="w-64" aria-label={label}>
        <DropdownMenuLabel className="flex flex-col">
          <span>{label}</span>
          <span className="text-2xs font-normal text-muted-foreground">
            {msg("Some features may change or not work as expected.")}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={problemReportUrl(info)} target="_blank" rel="noreferrer">
            <Bug className="size-4" />
            {msg("Report a problem")}
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setWhatsNewOpen(true)}>
          <ScrollText className="size-4" />
          {msg("What's new")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
