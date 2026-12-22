import type { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { cn } from "../../../../shared/lib/utils";

export const integrationRow = "flex items-center gap-3 border-t border-border/40 py-2 first:border-t-0";
export const integrationCommand = "flex items-center gap-2 border-t border-border/40 py-2 font-mono text-xs";

const dots = { connected: "bg-status-success", attention: "bg-status-warning", neutral: "bg-muted-foreground" };

export function IntegrationCardShell({ icon, name, description, statusLabel, statusTone, checking, settingsSectionId, actions, children }: {
  icon: ReactNode;
  name: string;
  description: ReactNode;
  statusLabel: string;
  statusTone: keyof typeof dots;
  checking?: boolean;
  settingsSectionId?: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="py-3" data-settings-section={settingsSectionId}>
      <header className="grid grid-cols-[auto_minmax(12rem,1fr)] gap-x-3 gap-y-2 text-xs @lg:grid-cols-[auto_1fr_auto]">
        <span className="text-muted-foreground">{icon}</span>
        <div>
          <h3 className="text-sm font-medium">{name}</h3>
          <p className="text-muted-foreground">{description}</p>
        </div>
        <div className="col-start-2 flex flex-wrap items-center gap-2 @lg:col-start-3">
          {actions}
          {checking ? (
            <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
          ) : (
            <span data-status-tone={statusTone} className="flex items-center gap-1.5">
              <i className={cn("size-1.5 rounded-full", dots[statusTone])} />
              {statusLabel}
            </span>
          )}
        </div>
      </header>
      {children}
    </section>
  );
}

export function IntegrationCardDetails({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("mt-2.5 grid gap-2 pl-8 empty:hidden", className)}>{children}</div>;
}
