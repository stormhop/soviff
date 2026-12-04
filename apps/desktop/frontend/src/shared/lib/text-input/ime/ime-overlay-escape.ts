import { isImeOwnedKeyboardEvent } from './ime-composition-keyboard-event'


export function handleImeOverlayEscape(
  event: KeyboardEvent,
  onEscapeKeyDown?: (event: KeyboardEvent) => void
): void {
  if (isImeOwnedKeyboardEvent(event)) {
    event.preventDefault()
    return
  }
  onEscapeKeyDown?.(event)
}
