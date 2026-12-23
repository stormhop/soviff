import type { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { cn } from "../../../shared/lib/utils";

const dots = { connected: "bg-status-success", attention: "bg-status-warning", error: "bg-destructive", neutral: "bg-muted-foreground" };

export type StatusTone = keyof typeof dots;

export const settingsSubrow = "flex items-center gap-3 border-t border-border/40 py-2 first:border-t-0";
export const settingsCommand = "flex items-center gap-2 border-t border-border/40 py-2 font-mono text-xs";

export function SettingsStatus({ tone, className, children }: { tone: StatusTone; className?: string; children: ReactNode }) {
  return (
    <span data-status-tone={tone} className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs", className)}>
      <i className={cn("size-1.5 shrink-0 rounded-full", dots[tone])} />
      {children}
    </span>
  );
}

export function SettingsItem({ id, icon, name, description, statusLabel, statusTone = "neutral", checking, settingsSectionId, actions, children }: {
  id?: string;
  icon: ReactNode;
  name: string;
  description: ReactNode;
  statusLabel?: string;
  statusTone?: StatusTone;
  checking?: boolean;
  settingsSectionId?: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section id={id} className="py-3" data-settings-section={settingsSectionId}>
      <header className="grid grid-cols-[auto_minmax(12rem,1fr)] gap-x-3 gap-y-2 text-xs @lg:grid-cols-[auto_1fr_auto]">
        <span className="text-muted-foreground">{icon}</span>
        <div>
          <h3 className="text-sm font-medium">{name}</h3>
          <p className="text-muted-foreground">{description}</p>
        </div>
        <div className="col-start-2 flex flex-wrap items-center gap-3 @lg:col-start-3">
          {actions}
          {checking ? (
            <span className="loading-cue">
              <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
            </span>
          ) : (
            statusLabel && <SettingsStatus tone={statusTone}>{statusLabel}</SettingsStatus>
          )}
        </div>
      </header>
      {children}
    </section>
  );
}

export function SettingsItemDetails({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mt-2.5 grid justify-items-start gap-2 pl-8 empty:hidden [&>:not(button)]:w-full [&>button[data-variant=ghost]]:-ml-2.5", className)}>{children}</div>;
}
