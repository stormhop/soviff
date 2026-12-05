import { msg } from "../../shared/i18n/use-translate";
import { ListFilter } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { Button } from "../../shared/ui/button";
import type { ReactNode } from "react";

export function RailPage({ children, className }: { children: ReactNode; className: string }) {
  return (
    <div className="@container/rail-page flex h-full min-h-0 min-w-0 flex-1 flex-col bg-worktree-sidebar">
      <main data-rail-page="" className={`relative mr-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-background text-foreground shadow-xs [--rail-page-gutter:24px] @max-[40rem]/rail-page:[--rail-page-gutter:16px] @max-[40rem]/rail-page:m-0 @max-[40rem]/rail-page:rounded-none @max-[40rem]/rail-page:border-r-0 @max-[40rem]/rail-page:border-b-0 @max-[40rem]/rail-page:shadow-none ${className}`}>
        {children}
      </main>
    </div>
  );
}

export function RailPageHeader({ title, count, scope, children }: { title: string; count?: number; scope?: ReactNode; children: ReactNode }) {
  return (
    <header className="flex h-13 shrink-0 items-center gap-3 border-b border-border px-(--rail-page-gutter)">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <h1 className="min-w-0 truncate text-[15px] font-semibold tracking-tight">{title}</h1>
        {count !== undefined && <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">{count}</span>}
        {scope}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </header>
  );
}

export function RailPageFilters({ count, children }: { count: number; children: ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost-muted"><ListFilter className="size-3.5" />{msg("Filter")}{count > 0 && <span className="tabular-nums">{count}</span>}</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-56 gap-2 p-3 text-xs">
        {children}
      </PopoverContent>
    </Popover>
  );
}
