import { cn } from '../../../shared/lib/utils'

export function NativeChatUserBubble({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-native-chat-user-message=""
      className={cn(
        'min-w-0 max-w-[80%] rounded-xl border border-(--workspace-line) bg-(--workspace-card) px-3.5 py-2.5 text-sm text-chat-foreground-strong',
        className
      )}
    >
      {children}
    </div>
  )
}
