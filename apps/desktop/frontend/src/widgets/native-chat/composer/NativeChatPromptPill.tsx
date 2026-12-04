import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'

export function NativeChatPromptPill({
  icon: Icon,
  avatar,
  label,
  spokenLabel,
  muted = false,
  selected,
  detail,
  trailing,
  ...badgeProps
}: {
  icon: LucideIcon
  avatar?: ReactNode
  label: string
  spokenLabel?: ReactNode
  muted?: boolean
  selected: boolean
  title?: string
  detail?: ReactNode
  trailing?: ReactNode
  className?: string
}): React.JSX.Element {

  const hidden = spokenLabel ? true : undefined
  return (
    <Badge
      dir="ltr"
      variant="promptPill"
      data-selected={selected}
      data-muted={muted || undefined}
      {...badgeProps}
    >
      {spokenLabel ? <span className="sr-only">{spokenLabel}</span> : null}
      {avatar ? (


        <span aria-hidden="true" className="relative mx-px size-3 shrink-0">
          <span className="absolute -inset-px flex">{avatar}</span>
        </span>
      ) : (
        <Icon aria-hidden="true" />
      )}
      <span aria-hidden={hidden} className={detail === undefined ? 'truncate' : 'shrink-0'}>
        {label}
      </span>
      {detail === undefined ? null : (
        <>
          <span aria-hidden className="shrink-0 opacity-70">
            ›
          </span>
          <span aria-hidden={hidden} className="min-w-0 truncate">
            {detail}
          </span>
        </>
      )}
      {trailing}
    </Badge>
  )
}
