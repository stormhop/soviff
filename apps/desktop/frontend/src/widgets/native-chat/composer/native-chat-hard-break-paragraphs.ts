import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'

export const NativeChatHardBreakParagraphs = Extension.create({
  name: 'nativeChatHardBreakParagraphs',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _oldState, state) => {
          if (!transactions.some((transaction) => transaction.docChanged)) {
            return null
          }
          const hardBreaks: number[] = []
          state.doc.descendants((node, pos) => {
            if (node.type.name === 'hardBreak') {
              hardBreaks.push(pos)
            }
          })
          if (hardBreaks.length === 0) {
            return null
          }
          const tr = state.tr
          for (const pos of hardBreaks.reverse()) {
            tr.delete(pos, pos + 1).split(pos)
          }
          return tr
        }
      })
    ]
  }
})
