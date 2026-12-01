import { useEffect } from "react";
import { Icon, type IconName } from "./Icon";

export type ToastItem = {
  id: string;
  text: string;
  icon?: IconName;
  actionLabel?: string;
  onAction?: () => void;
};

function Toast({ item, onDismiss }: { item: ToastItem; onDismiss: (id: string) => void }) {
  const { id, text, onAction, actionLabel } = item;
  const duration = onAction ? 5000 : 2600;

  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(id), duration);
    return () => window.clearTimeout(timer);
  }, [id, text, duration, onDismiss]);

  return (
    <div className="toast">
      <Icon name={item.icon ?? "check"} size={14} />
      <span>{text}</span>
      {actionLabel && onAction && (
        <button type="button" className="btn sm" onClick={onAction}>{actionLabel}</button>
      )}
      {onAction && (
        <button className="ib sm" aria-label="Dismiss notification" onClick={() => onDismiss(id)}>
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  );
}

export function ToastStack({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((item) => (
        <Toast key={item.id} item={item} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
