import type { ReactNode } from "react";

export function SettingsGroup({
  title,
  description,
  action,
  children,
  id,
}: {
  title?: ReactNode;
  description?: string;
  action?: ReactNode;
  children?: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="settings-group space-y-3">
      {(title || action) && (
        <div className="flex flex-wrap items-end justify-between gap-3 px-1">
          <div className="min-w-0 space-y-1">
            {title && (
              <h2
                data-settings-group-heading=""
                className="font-semibold leading-tight"
              >
                {title}
              </h2>
            )}
            {description && (
              <p className="text-xs text-muted-foreground">{description}</p>
            )}
          </div>
          {action}
        </div>
      )}
      {children && (
        <div
          data-settings-group-card=""
          className="rounded-xl border border-border bg-card/50 px-5 shadow-xs"
        >
          {children}
        </div>
      )}
    </section>
  );
}
