import * as React from 'react'
import * as TooltipPrimitive from 'radix-ui/tooltip'

import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'
import { isKeyboardOrVirtualFocus } from '@/lib/keyboard/keyboard-input-modality'
import { PortalContainerContext, usePortalContainer } from './portal-container-context'

function TooltipProvider({
  delayDuration = 600,
  skipDelayDuration = 0,
  disableHoverableContent = true,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {

  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      skipDelayDuration={skipDelayDuration}
      disableHoverableContent={disableHoverableContent}
      {...props}
    />
  )
}

function Tooltip({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      onFocus={(event) => {
        onFocus?.(event)

        if (!isKeyboardOrVirtualFocus()) {
          event.preventDefault()
        }
      }}
      {...props}
    />
  )
}

const TAB_PREVIEW_CLASSES =
  'w-64 max-w-[calc(100vw-1rem)] border border-border bg-popover p-3 text-popover-foreground shadow-floating motion-safe:animate-in motion-safe:fade-in-0 data-[state=closed]:animate-none'

const tooltipContentVariants = cva('z-[90] rounded-md text-xs', {
  variants: {
    variant: {
      default:
        'pointer-events-none w-fit origin-(--radix-tooltip-content-transform-origin) animate-in bg-foreground px-3 py-1.5 text-balance text-background fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
      'tab-preview': ['pointer-events-none', TAB_PREVIEW_CLASSES],

      'tab-preview-interactive': TAB_PREVIEW_CLASSES,

      'notice-card':
        'w-64 max-w-[calc(100vw-1rem)] border border-(--notice-border) bg-(--notice-surface) p-3 text-popover-foreground shadow-notice [--accent:var(--notice-accent)] [--muted-foreground:var(--notice-muted-foreground)] motion-safe:animate-in motion-safe:fade-in-0 data-[state=closed]:animate-none'
    },
    wrap: {
      default: '',

      normal: 'text-wrap'
    }
  },
  defaultVariants: { variant: 'default', wrap: 'default' }
})

const FILLED_ARROW_CLASSES =
  'translate-y-[calc(-50%_-_2px)] rounded-[2px] bg-foreground fill-foreground'

const tooltipArrowVariants = cva('size-2.5 rotate-45', {
  variants: {
    variant: {
      default: FILLED_ARROW_CLASSES,
      'tab-preview': FILLED_ARROW_CLASSES,
      'tab-preview-interactive': FILLED_ARROW_CLASSES,
      'notice-card':
        'translate-y-[calc(-50%_+_1px)] rounded-br-[2px] border-r border-b border-(--notice-border) bg-(--notice-surface) fill-transparent'
    }
  },
  defaultVariants: { variant: 'default' }
})

function TooltipContent({
  className,
  sideOffset = 0,
  showArrow = true,
  portalContainer,
  variant,
  wrap,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> &
  VariantProps<typeof tooltipContentVariants> & {
    showArrow?: boolean
    onPlaced?: () => void
    portalContainer?: HTMLElement | null
  }) {
  const container = usePortalContainer(portalContainer)
  return (
    <PortalContainerContext value={container}>
      <TooltipPrimitive.Portal container={container ?? undefined}>
        <TooltipPrimitive.Content
          data-slot="tooltip-content"
          sideOffset={sideOffset}

          className={cn(tooltipContentVariants({ variant, wrap }), className)}
          {...props}
        >
          {children}
          {showArrow ? (
            <TooltipPrimitive.Arrow
              className={tooltipArrowVariants({ variant: variant ?? 'default' })}
            />
          ) : null}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </PortalContainerContext>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
