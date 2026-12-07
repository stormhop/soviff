import type { ReactNode } from "react";

export function SettingsGroup({
  title,
  description,
  action,
  children,
  id,
  actionInline = false,
  transparent = false,
}: {
  title?: ReactNode;
  description?: string;
  action?: ReactNode;
  children?: ReactNode;
  id?: string;
  actionInline?: boolean;
  transparent?: boolean;
}) {
  return (
    <section id={id} className="settings-group space-y-3">
      {(title || action) && (
        <div
          className={`flex ${actionInline ? "flex-nowrap items-end" : "flex-wrap items-end"} justify-between gap-3 px-1`}
        >
          <div
            className={`${actionInline ? "min-w-0 flex-1" : "min-w-0"} space-y-1`}
          >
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
          {action && (
            <div className={actionInline ? "shrink-0" : undefined}>
              {action}
            </div>
          )}
        </div>
      )}
      {children && (
        <div
          data-settings-group-card=""
          className={`rounded-xl border border-border px-5 shadow-xs ${transparent ? "bg-transparent" : "bg-card/50"}`}
        >
          {children}
        </div>
      )}
    </section>
  );
}
