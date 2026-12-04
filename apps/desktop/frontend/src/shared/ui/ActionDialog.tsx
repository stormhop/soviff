import { useRef, type ReactNode } from "react";
import * as Dialog from "radix-ui/dialog";

export function WorkspaceDialog({ label, className = "", role, onDismiss, children }: {
  label: string;
  className?: string;
  role?: "alertdialog";
  onDismiss: () => void;
  children: ReactNode;
}) {
  const trigger = useRef(document.activeElement);
  return <Dialog.Root open onOpenChange={open => { if (!open) onDismiss(); }}>
    <Dialog.Portal container={document.querySelector(".hk-window")}>
      <Dialog.Overlay className="shell-modal-overlay" />
      <Dialog.Content className={`shell-modal modal ${className}`} role={role ?? "dialog"} aria-label={label} aria-describedby={undefined}
        onCloseAutoFocus={event => {
          if (trigger.current instanceof HTMLElement && trigger.current.isConnected) {
            event.preventDefault();
            trigger.current.focus();
          }
        }}
        onOpenAutoFocus={event => {
          const field = (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-dialog-focus],input");
          if (field) { event.preventDefault(); field.focus(); }
        }}>
        <Dialog.Title className="sr-only">{label}</Dialog.Title>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
