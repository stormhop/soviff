import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'

export function NativeChatComposerPrimaryButton({
  variant = 'default',
  size = 'default',
  focusComposer,
  ...props
}: Omit<ComponentProps<typeof Button>, 'size' | 'className' | 'onMouseDown'> & {
  size?: 'default' | 'compact'
  focusComposer?: () => void
}): React.JSX.Element {
  return (
    <Button
      type="button"
      data-composer-primary=""
      variant={variant}
      size={size === 'compact' ? 'icon-round-compact' : 'icon-round'}
      {...props}
      onMouseDown={(event) => {

        event.preventDefault()

        const button = event.currentTarget
        const focusedChat = button.ownerDocument.activeElement
          ?.closest('[data-native-chat-prompt-editor]')
          ?.closest('[data-native-chat-root]')
        if (event.button === 0 && focusedChat && !focusedChat.contains(button)) {
          focusComposer?.()
        }
      }}
    />
  )
}
