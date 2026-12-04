import * as React from 'react'
import { useComposedRefs } from 'radix-ui/internal'

const ITEM_SELECTOR = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
const OPEN_POPOVER_TRIGGER_SELECTOR = '[data-slot="popover-trigger"][aria-expanded="true"]'

type Point = { x: number; y: number }

type MenuPointerHighlightState = {
  
  pointer: Point | null
  pointerMovePrevented: boolean
  frame: number
}

function isEditableFocused(): boolean {
  const active = document.activeElement
  return active instanceof Element && active.matches(EDITABLE_SELECTOR)
}


function syncMenuHighlightAtPoint(content: HTMLElement, x: number, y: number): void {
  if (
    content.getAttribute('data-state') === 'closed' ||
    isEditableFocused() ||
    content.querySelector(OPEN_POPOVER_TRIGGER_SELECTOR)
  ) {
    return
  }
  const hit = document.elementFromPoint(x, y)


  if (!hit || !content.contains(hit)) {
    return
  }
  const active = document.activeElement
  const item = hit.closest(ITEM_SELECTOR)
  if (
    item instanceof HTMLElement &&
    content.contains(item) &&
    !item.hasAttribute('data-disabled')
  ) {
    if (!item.contains(active)) {
      item.focus({ preventScroll: true })
    }
    return
  }

  if (
    active instanceof Element &&
    active !== content &&
    content.contains(active) &&
    active.matches(ITEM_SELECTOR)
  ) {
    content.focus({ preventScroll: true })
  }
}

type Handlers = {
  onWheel?: React.WheelEventHandler<HTMLDivElement>
  onPointerMove?: React.PointerEventHandler<HTMLDivElement>
  onPointerOver?: React.PointerEventHandler<HTMLDivElement>
  onPointerLeave?: React.PointerEventHandler<HTMLDivElement>
  onKeyDownCapture?: React.KeyboardEventHandler<HTMLDivElement>
  onScrollCapture?: React.UIEventHandler<HTMLDivElement>
}

function resetPointerTracking(state: MenuPointerHighlightState): void {
  cancelAnimationFrame(state.frame)
  state.pointer = null
  state.pointerMovePrevented = false
  state.frame = 0
}


export function useMenuPointerHighlight(
  props: Handlers & { ref?: React.Ref<HTMLDivElement> }
): Required<Handlers> & { ref: React.RefCallback<HTMLDivElement> } {
  const stateRef = React.useRef<MenuPointerHighlightState>({
    pointer: null,
    pointerMovePrevented: false,
    frame: 0
  })
  const [content, setContent] = React.useState<HTMLDivElement | null>(null)
  const trackContent = React.useCallback((content: HTMLDivElement | null) => {
    resetPointerTracking(stateRef.current)
    setContent(content)
  }, [])

  React.useEffect(() => {
    if (!content) {
      return
    }
    const state = stateRef.current

    const observer = new MutationObserver(() => resetPointerTracking(state))
    observer.observe(content, { attributes: true, attributeFilter: ['data-state'] })
    return () => {
      observer.disconnect()
      resetPointerTracking(state)
    }
  }, [content])
  const ref = useComposedRefs(props.ref, trackContent)

  return {
    ref,
    onWheel: (event) => {
      props.onWheel?.(event)
      stateRef.current.pointer = { x: event.clientX, y: event.clientY }
    },
    onPointerMove: (event) => {
      props.onPointerMove?.(event)
      const state = stateRef.current
      if (event.pointerType !== 'mouse') {
        return
      }

      state.pointerMovePrevented = event.defaultPrevented
      if (!state.pointer || state.pointerMovePrevented) {
        return
      }
      state.pointer = { x: event.clientX, y: event.clientY }
    },

    onPointerOver: (event) => {
      props.onPointerOver?.(event)
      const { pointer, pointerMovePrevented } = stateRef.current
      if (
        !pointerMovePrevented &&
        event.pointerType === 'mouse' &&
        pointer?.x === event.clientX &&
        pointer.y === event.clientY
      ) {
        syncMenuHighlightAtPoint(event.currentTarget, event.clientX, event.clientY)
      }
    },
    onPointerLeave: (event) => {
      props.onPointerLeave?.(event)
      resetPointerTracking(stateRef.current)
    },

    onKeyDownCapture: (event) => {
      resetPointerTracking(stateRef.current)
      props.onKeyDownCapture?.(event)
    },

    onScrollCapture: (event) => {
      props.onScrollCapture?.(event)
      const state = stateRef.current
      if (!state.pointer || state.pointerMovePrevented || state.frame) {
        return
      }
      const content = event.currentTarget
      state.frame = requestAnimationFrame(() => {
        state.frame = 0
        if (state.pointer && !state.pointerMovePrevented) {
          syncMenuHighlightAtPoint(content, state.pointer.x, state.pointer.y)
        }
      })
    }
  }
}
