import type * as React from 'react'


export function keepFocusWhileMenuCloses(
  handler: React.PointerEventHandler<HTMLDivElement> | undefined
): React.PointerEventHandler<HTMLDivElement> {
  return (event) => {
    handler?.(event)
    if (event.currentTarget.closest('[role="menu"]')?.getAttribute('data-state') === 'closed') {
      event.preventDefault()
    }
  }
}
