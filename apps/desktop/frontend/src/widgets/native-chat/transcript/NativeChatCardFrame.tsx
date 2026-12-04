import type { ReactNode } from 'react'

export function NativeChatCardFrame({
  avatar,
  heading,
  status,
  trailing,
  title,
  footer,
  label,
  children
}: {
  avatar?: ReactNode

  heading?: ReactNode

  status?: ReactNode
  trailing?: ReactNode
  title?: ReactNode

  footer?: ReactNode

  label?: string
  children?: ReactNode
}): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={label ?? (typeof title === 'string' ? title : undefined)}

      className="@container/card w-full min-w-0 rounded-xl border border-border [--card:color-mix(in_srgb,var(--chat-source-foreground)_var(--chat-user-mix),var(--chat-canvas))] [--muted:color-mix(in_srgb,var(--chat-source-foreground)_7%,var(--card))] bg-card text-sm text-card-foreground shadow-xs"
    >
      <div className="flex gap-3 p-3">
        {avatar}
        <div className="min-w-0 flex-1">
          {heading || status || trailing ? (

            <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
              <span className="min-w-0 [overflow-wrap:anywhere]">{heading}</span>
              {status || trailing ? (
                <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-1.5">
                  {status}
                  {trailing}
                </div>
              ) : null}
            </div>
          ) : null}
          {title ? (
            <div className="font-semibold text-foreground [overflow-wrap:anywhere]">{title}</div>
          ) : null}
          {children}
        </div>
      </div>
      {footer ? <div className="border-t border-border px-3 py-2">{footer}</div> : null}
    </div>
  )
}
