import { getShortcutPlatform } from './shortcut-platform'

type CaretKeyEvent = {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}


export function isCommandInputCaretKey(event: CaretKeyEvent): boolean {
  if (
    (event.key !== 'Home' && event.key !== 'End') ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey
  ) {
    return false
  }

  return event.shiftKey || getShortcutPlatform() !== 'darwin'
}
