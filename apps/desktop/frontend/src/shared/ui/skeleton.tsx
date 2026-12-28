import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useTranslate } from "../i18n/use-translate";

const widths = ["w-3/5", "w-2/5", "w-1/2", "w-2/3", "w-1/3", "w-1/2"];

export const Bone = ({ className }: { className: string }) => (
  <span className={cn("block shrink-0 animate-pulse rounded bg-foreground/10 motion-reduce:animate-none", className)} />
);

export function Skeleton({ label, className, children }: { label?: string; className?: string; children: ReactNode }) {
  const { msg } = useTranslate();
  return (
    <div role="status" aria-label={label ?? msg("Loading…")} className={cn("loading-cue w-full min-w-0", className)}>
      {children}
    </div>
  );
}

export function SkeletonRows({ label, rows = 6, icon, detail, trailing, className, rowClassName }: {
  label?: string;
  rows?: number;
  icon?: boolean;
  detail?: boolean;
  trailing?: boolean;
  className?: string;
  rowClassName?: string;
}) {
  return (
    <Skeleton label={label} className={className}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={cn("flex items-center gap-3 py-2.5", rowClassName)}>
          {icon && <Bone className="size-5 rounded-md" />}
          <span className="grid min-w-0 flex-1 gap-2">
            <Bone className={cn("h-3", widths[index % widths.length])} />
            {detail && <Bone className={cn("h-2.5 opacity-60", widths[(index + 2) % widths.length])} />}
          </span>
          {trailing && <Bone className="h-3 w-14" />}
        </div>
      ))}
    </Skeleton>
  );
}

export function SkeletonText({ label, lines = 3, className }: { label?: string; lines?: number; className?: string }) {
  return (
    <Skeleton label={label} className={cn("grid gap-2", className)}>
      {Array.from({ length: lines }, (_, index) => <Bone key={index} className={cn("h-3", index === lines - 1 ? "w-3/5" : "w-full")} />)}
    </Skeleton>
  );
}

export function SkeletonCode({ label, lines = 14, className }: { label?: string; lines?: number; className?: string }) {
  return (
    <Skeleton label={label} className={cn("grid content-start gap-2.5 overflow-hidden p-4", className)}>
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} className="flex gap-4">
          <Bone className="h-2.5 w-5 opacity-60" />
          <Bone className={cn("h-2.5", ["ml-0", "ml-4", "ml-8", "ml-8", "ml-4"][index % 5], widths[index % widths.length])} />
        </span>
      ))}
    </Skeleton>
  );
}

export function SkeletonPage() {
  return (
    <Skeleton className="flex h-full flex-1 flex-col">
      <div className="section-header flex items-center gap-3 border-b border-border"><Bone className="h-3.5 w-24" /><Bone className="h-6 w-32" /></div>
      <div className="flex h-10 items-center gap-4 border-b border-border px-(--rail-page-gutter)"><Bone className="h-3 w-16" /><Bone className="h-3 w-16" /><span className="flex-1" /><Bone className="h-6 w-48" /></div>
      <div className="grid gap-5 px-(--rail-page-gutter) py-4">
        {widths.map((width, index) => <span key={index} className="grid gap-2"><Bone className={cn("h-3", width)} /><Bone className="h-2.5 w-1/4 opacity-60" /></span>)}
      </div>
    </Skeleton>
  );
}
