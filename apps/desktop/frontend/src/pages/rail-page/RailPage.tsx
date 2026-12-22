import React, { forwardRef } from "react";
import { ListFilter, Search, X } from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../../shared/ui/popover";
import { Button } from "../../shared/ui/button";
import { Input } from "../../shared/ui/input";
import { ToggleGroup, ToggleGroupItem } from "../../shared/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../shared/ui/tooltip";
import { RefreshIcon } from "@/components/ui/refresh-icon";
import { formatKeys } from "../../app/platform";
import { StatusBarRestore } from "../../widgets/app-shell/ui/ShellChrome";
import { useFindInput } from "../../shared/ui/use-find-input";

export const RAIL_PAGE_GUTTER_X = "px-(--rail-page-gutter)";
export const RAIL_PAGE_HIDE_NARROW = "@max-[40rem]/rail-page:hidden";

export function RailPage({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="@container/rail-page flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <main
        data-rail-page=""
        className={cn(
          "rail-page relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
          className,
        )}
      >
        {children}
      </main>
    </div>
  );
}

export function RailPageBody({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", className)}>{children}</div>;
}

export const RailPageScroll = forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & { containerGutter?: boolean }
>(function RailPageScroll({ containerGutter = false, className, ...props }, ref) {
  return (
    <div
      ref={ref}
      className={cn("rail-page-scroll-region", className)}
      data-rail-page-container-gutter={containerGutter ? "" : undefined}
      {...props}
    />
  );
});

export function RailPageHeader({
  title,
  count,
  scope,
  children,
}: {
  title: string;
  count?: number;
  scope?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <header
      data-rail-page-header=""
      className="section-header"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <h1 className="truncate">{title}</h1>
        {count !== undefined && (
          <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-muted px-1.5 text-2xs font-medium tabular-nums text-muted-foreground">
            {count}
          </span>
        )}
        {scope && (
          <div className="flex min-w-0 max-w-max grow shrink-0 basis-[min(calc(var(--spacing)*64),70%)] items-center gap-1.5">
            {scope}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <StatusBarRestore />
        {children}
      </div>
    </header>
  );
}

export function RailPageToolbar({
  start,
  end,
  className,
}: {
  start?: React.ReactNode;
  end?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      data-rail-page-toolbar=""
      className={cn(
        "flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-border",
        RAIL_PAGE_GUTTER_X,
        className,
      )}
    >
      {start ? (
        <div className="scrollbar-none flex h-10 min-w-0 items-stretch overflow-x-auto overflow-y-hidden">
          {start}
        </div>
      ) : (
        <div />
      )}
      {end ? <div className="flex h-10 min-w-0 shrink-0 items-center gap-1.5">{end}</div> : null}
    </div>
  );
}

export type RailPageViewItem<T extends string> = {
  value: T;
  label: React.ReactNode;
  count?: number | null;
  disabled?: boolean;
};

export function RailPageViews<T extends string>({
  label,
  items,
  value,
  onValueChange,
  onReselect,
}: {
  label: string;
  items: readonly RailPageViewItem<T>[];
  value: T | null;
  onValueChange: (next: T) => void;
  onReselect?: (current: T) => void;
}) {
  const showCounts = items.length > 0 && items.every((item) => typeof item.count === "number");
  return (
    <ToggleGroup
      type="single"
      variant="underline"
      size="sm"
      value={value ?? ""}
      role="group"
      aria-label={label}
      onValueChange={(next) => {
        if (next === "") {
          if (value !== null) {
            onReselect?.(value);
          }
          return;
        }
        const item = items.find(({ value: option }) => option === next);
        if (item) {
          onValueChange(item.value);
        }
      }}
    >
      {items.map((item) => (
        <ToggleGroupItem key={item.value} value={item.value} disabled={item.disabled} className="group/view">
          <span>{item.label}</span>
          {showCounts && typeof item.count === "number" ? (
            <span className="text-2xs tabular-nums text-muted-foreground group-data-[state=on]/view:text-(--workspace-accent)">{item.count}</span>
          ) : null}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

export const RailPageFilterButton = forwardRef<
  HTMLButtonElement,
  Omit<React.ComponentProps<typeof Button>, "variant" | "size" | "children"> & {
    activeCount: number;
    label?: string;
  }
>(function RailPageFilterButton({ activeCount, label, ...props }, ref) {
  const text = label ?? msg("Filters");
  return (
    <Button
      ref={ref}
      type="button"
      variant="outline"
      size="toolbar"
      aria-label={activeCount > 0 ? `${text} (${activeCount})` : text}
      data-rail-page-filter=""
      {...props}
    >
      <ListFilter className="size-3.5" />
      <span className={RAIL_PAGE_HIDE_NARROW}>{text}</span>
      {activeCount > 0 ? (
        <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-muted px-1 text-3xs font-semibold tabular-nums text-foreground">
          {activeCount}
        </span>
      ) : null}
    </Button>
  );
});

export function RailPageRefreshButton({
  label,
  busy,
  disabled,
  onRefresh,
}: {
  label: string;
  busy: boolean;
  disabled?: boolean;
  onRefresh: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-toolbar"
          onClick={onRefresh}
          disabled={disabled || busy}
          aria-busy={busy || undefined}
          aria-label={label}
        >
          <RefreshIcon busy={busy} size={14} />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export function RailPagePrimaryButton({
  label,
  icon,
  disabled,
  onClick,
  ariaLabel,
}: {
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
  ariaLabel?: string;
}) {
  return (
    <Button
      type="button"
      size="toolbar"
      disabled={disabled}
      aria-label={ariaLabel ?? label}
      onClick={onClick}
    >
      {icon}
      <span className={RAIL_PAGE_HIDE_NARROW}>{label}</span>
    </Button>
  );
}

export function RailPageSearchInput({
  inputRef,
  value,
  onChange,
  onClear,
  onKeyDown,
  placeholder,
  ariaLabel,
  disabled,
  clearLabel,
  shortcut = true,
}: {
  inputRef?: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  placeholder: string;
  ariaLabel: string;
  disabled?: boolean;
  clearLabel?: string;
  shortcut?: boolean;
}) {
  const findRef = useFindInput();
  const ref = inputRef ?? findRef;
  return (
    <div className="group/rail-search relative flex w-60 min-w-0 max-w-full flex-none items-center @max-[48rem]/rail-page:w-48">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={ref}
        type="search"
        className={`[&::-webkit-search-cancel-button]:appearance-none ${value ? "pr-8" : shortcut ? "pr-12 group-focus-within/rail-search:pr-2 @max-[48rem]/rail-page:pr-2" : ""}`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        aria-label={ariaLabel}
        density="compact"
        inset="leadingIcon"
      />
      {value ? (
        <button
          type="button"
          aria-label={clearLabel ?? msg("Clear search")}
          onClick={() => {
            onClear();
            ref.current?.focus({ preventScroll: true });
          }}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground transition hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      ) : shortcut ? (
        <kbd
          aria-hidden
          className="pointer-events-none absolute right-1.5 top-1/2 inline-flex h-4 min-w-4 -translate-y-1/2 items-center justify-center rounded border border-border/80 bg-muted/60 px-1 font-sans text-3xs leading-none text-muted-foreground group-focus-within/rail-search:hidden @max-[48rem]/rail-page:hidden"
        >
          {formatKeys(["mod", "F"])}
        </kbd>
      ) : null}
    </div>
  );
}

export function RailPageFilters({ count, children }: { count: number; children: React.ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <RailPageFilterButton activeCount={count} />
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-56 gap-2 p-3 text-xs">
        {children}
      </PopoverContent>
    </Popover>
  );
}
