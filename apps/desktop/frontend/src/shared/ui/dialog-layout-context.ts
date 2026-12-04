import { createContext, useContext } from 'react'

export type UnifiedDialogSize = 'confirm' | 'form' | 'list' | 'review'

export type DialogLayout = {
  
  unified: boolean
  
  busy: boolean
  
  hasCloseButton: boolean
}

export const DialogLayoutContext = createContext<DialogLayout>({
  unified: false,
  busy: false,
  hasCloseButton: false
})

export function useDialogLayout(): DialogLayout {
  return useContext(DialogLayoutContext)
}

export function isUnifiedDialogSize(size: string | undefined): size is UnifiedDialogSize {
  return size === 'confirm' || size === 'form' || size === 'list' || size === 'review'
}
