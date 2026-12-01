import { useLayoutEffect, useRef, type ReactNode } from "react";

export function WorkspaceDialog({
  label, className = "", role, onDismiss, children,
}: {
  label: string;
  className?: string;
  role?: "alertdialog";
  onDismiss: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const initialFocus = dialog.querySelector<HTMLElement>("[data-dialog-focus]") || dialog.querySelector("input");
    initialFocus?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      aria-label={label}
      role={role}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        const outside = event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
        if (outside) onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}
