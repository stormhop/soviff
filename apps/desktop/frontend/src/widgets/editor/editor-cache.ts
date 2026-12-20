type Disposable = { dispose(): void };

export function editorCache<T extends Disposable>() {
  const idle = new Map<HTMLElement, { editor: T; timer: ReturnType<typeof setTimeout> }>();
  function take(node: HTMLElement) {
    const held = idle.get(node);
    if (!held) return;
    idle.delete(node);
    clearTimeout(held.timer);
    return held.editor;
  }
  function release(node: HTMLElement, editor: T) {
    if (!node.isConnected) {
      editor.dispose();
      return;
    }
    take(node)?.dispose();
    if (idle.size >= 2) take(idle.keys().next().value!)?.dispose();
    const timer = setTimeout(() => take(node)?.dispose(), 15000);
    idle.set(node, { editor, timer });
  }
  return { take, release };
}
