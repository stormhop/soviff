import { msg } from "../../../shared/i18n/use-translate";
import { useCallback, useEffect, useRef, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/utils'
import { Button } from "@/components/ui/button"
import type { Usage } from "../../../entities/session/model/types"
import { formatContextTokenCount } from './model/context-usage'

const RING_SIZE = 16
const RING_STROKE = 2
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
const HOVER_OPEN_DELAY_MS = 150
const HOVER_CLOSE_DELAY_MS = 100

function useContextCardOpen(): {
  open: boolean
  setOpen: (next: boolean) => void
  setOpenAfterHover: (next: boolean) => void
} {
  const [open, setOpenState] = useState(false)
  const cancelPendingHover = useRef<(() => void) | null>(null)
  const dropPendingHover = useCallback((): void => {
    cancelPendingHover.current?.()
    cancelPendingHover.current = null
  }, [])
  useEffect(() => dropPendingHover, [dropPendingHover])
  const setOpen = useCallback(
    (next: boolean): void => {
      dropPendingHover()
      setOpenState(next)
    },
    [dropPendingHover]
  )
  const setOpenAfterHover = useCallback(
    (next: boolean): void => {
      dropPendingHover()

      const onKeyDown = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          dropPendingHover()
        }
      }
      const timer = setTimeout(
        () => setOpen(next),
        next ? HOVER_OPEN_DELAY_MS : HOVER_CLOSE_DELAY_MS
      )
      document.addEventListener('keydown', onKeyDown, true)
      cancelPendingHover.current = () => {
        clearTimeout(timer)
        document.removeEventListener('keydown', onKeyDown, true)
      }
    },
    [dropPendingHover, setOpen]
  )
  return { open, setOpen, setOpenAfterHover }
}

export function NativeChatContextUsageRing({ usage, onCompact }: {
  usage: Usage
  onCompact?: () => void
}): React.JSX.Element {
  const { t } = useTranslate()
  const used = usage.contextTokens ?? 0
  const capacity = usage.contextWindow ?? 0
  const filled = capacity > 0 ? Math.min(100, Math.max(0, Math.round(100 * used / capacity))) : 0
  const critical = filled >= 90
  const tokens = {used:formatContextTokenCount(used),window:formatContextTokenCount(capacity)}
  const label = t('components.native-chat.contextUsage.label', 'Context {{used}} of {{window}} tokens, {{percent}}% used', {...tokens,percent:filled})
  const { open, setOpen, setOpenAfterHover } = useContextCardOpen()
  const [compacting, setCompacting] = useState(false)
  const rows = [["Input",usage.inputTokens],["Output",usage.outputTokens],["Cached",usage.cachedTokens]] as const
  return (
    <div
      className="flex"

      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') {
          setOpenAfterHover(true)
        }
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') {
          setOpenAfterHover(false)
        }
      }}
      onContextMenu={() => setOpen(false)}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={label}
            aria-expanded={open}
            data-native-chat-context-usage={filled}
            className={cn(
              'flex h-7 min-w-7 items-center justify-center gap-1 rounded-md px-1.5 text-2xs tabular-nums text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11',
              critical && 'text-destructive'
            )}

            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {

              event.preventDefault()
              setOpen(true)
            }}
          >
            <svg
              width={RING_SIZE}
              height={RING_SIZE}
              viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
              aria-hidden="true"
              className="-rotate-90"
            >
              <circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth={RING_STROKE}
                className="opacity-25"
              />
              <circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth={RING_STROKE}
                strokeLinecap="round"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={RING_CIRCUMFERENCE * (1 - filled / 100)}
              />
            </svg>
            <span className="native-chat-context-percent">
              <span className="native-chat-context-label">{msg("Context")} </span>{filled}%
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          aria-label={label}
          side="top"
          align="end"
          sideOffset={8}
          className="w-72"
          onOpenAutoFocus={(event) => event.preventDefault()}

          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <div className="p-4">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium text-foreground">
                {t('components.native-chat.contextUsage.title', 'Context')}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {tokens.used}/{tokens.window}
              </span>
            </div>
            <Progress value={filled} aria-label={label} className="mt-2 h-1.5" />
            <dl className="mt-3 space-y-1 text-xs">
              {rows.map(([name,count]) => count ? <div key={name} className="flex justify-between gap-3"><dt>{msg(name)}</dt><dd className="tabular-nums text-muted-foreground">{formatContextTokenCount(count)}</dd></div> : null)}
              {usage.costKnown && typeof usage.costUSD === "number" && (
                <div className="flex justify-between gap-3 border-t border-border/60 pt-1">
                  <dt>{msg("Cost")}</dt>
                  <dd className="tabular-nums text-muted-foreground">${usage.costUSD.toFixed(4)}</dd>
                </div>
              )}
            </dl>
            {onCompact && <Button variant="outline" size="xs" className="mt-3 w-full" disabled={compacting} onClick={async () => {
              setCompacting(true)
              try {
                await onCompact()
                setOpen(false)
              } finally {
                setCompacting(false)
              }
            }}>{compacting ? msg("Compacting…") : msg("Compact context")}</Button>}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}
