export function NativeChatDividerRow({ label, children }: { label: string; children?: React.ReactNode }) {
  return (
    <div role="separator" aria-label={label} className="flex items-center gap-3 py-2 text-xs text-chat-foreground-faint before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
      {children ?? label}
    </div>
  );
}
