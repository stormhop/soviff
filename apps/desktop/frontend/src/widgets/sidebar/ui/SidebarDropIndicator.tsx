export function SidebarDropIndicator({ edge, outside }: { edge: "top" | "bottom"; outside?: boolean }) {
  return (
    <div
      role="presentation"
      className={
        "pointer-events-none absolute inset-x-1 z-30 flex h-3 items-center " +
        (edge === "top" ? "top-0 -translate-y-1/2" : "bottom-0 translate-y-1/2")
      }
      style={outside ? { left: "calc(0.25rem - var(--ws-group-inset, 0px))" } : undefined}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-worktree-sidebar-ring shadow-[0_0_0_2px_var(--worktree-sidebar)]" />
      <span className="h-0.5 flex-1 rounded-full bg-worktree-sidebar-ring shadow-[0_0_0_2px_var(--worktree-sidebar)]" />
      <span className="size-1.5 shrink-0 rounded-full bg-worktree-sidebar-ring shadow-[0_0_0_2px_var(--worktree-sidebar)]" />
    </div>
  );
}
