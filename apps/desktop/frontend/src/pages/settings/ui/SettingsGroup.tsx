import type { ReactNode } from "react";

export function SettingsGroup({
  title,
  description,
  action,
  children,
  id,
  actionInline = false,
}: {
  title?: ReactNode;
  description?: string;
  action?: ReactNode;
  children?: ReactNode;
  id?: string;
  actionInline?: boolean;
}) {
  return (
    <section id={id} className="settings-group space-y-2">
      {(title || action) && (
        <div
          className={`flex ${actionInline ? "flex-nowrap items-end" : "flex-wrap items-end"} justify-between gap-3`}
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
            <div data-settings-group-action="" className={actionInline ? "shrink-0" : undefined}>
              {action}
            </div>
          )}
        </div>
      )}
      {children && (
        <div data-settings-group-card="" className="border-y border-border">
          {children}
        </div>
      )}
    </section>
  );
}

export function SettingsEmpty({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-sm text-muted-foreground">
      <span
        className="grid size-10 place-items-center rounded-xl border border-border bg-card text-foreground"
        aria-hidden
      >
        {icon}
      </span>
      {children}
    </div>
  );
}
