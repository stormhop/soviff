import type { ReactNode, Ref } from 'react'
import { cn } from '../../../shared/lib/utils'
const NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS = 'mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5 px-[5px]'

export function NativeChatTranscriptColumn({
  ref,
  className,
  children
}: {
  ref?: Ref<HTMLDivElement>
  className?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      ref={ref}
      data-native-chat-transcript-column

      className={cn(NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS, className)}
    >
      {children}
    </div>
  )
}
