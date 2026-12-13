import { useEffect, useRef } from "react";
import { INLINE_ACTION_CLASS_NAMES, toast } from "./sonner";
import { Icon, type IconName } from "./Icon";

export type ToastItem = {
  id: string;
  text: string;
  compact?: boolean;
  icon?: IconName;
  actionLabel?: string;
  onAction?: () => void;
};

export function ToastStack({
  items,
  onDismiss,
}: {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  const previous = useRef(new Map<string, ToastItem>());
  useEffect(() => {
    const next = new Map(items.map((item) => [item.id, item]));
    for (const id of previous.current.keys())
      if (!next.has(id)) toast.dismiss(id);
    for (const item of items) {
      const old = previous.current.get(item.id);
      if (
        old?.text === item.text &&
        old.compact === item.compact &&
        old.onAction === item.onAction &&
        old.icon === item.icon &&
        old.actionLabel === item.actionLabel
      )
        continue;
      const dismiss = () => onDismiss(item.id);
      toast(item.text, {
        id: item.id,
        duration: item.onAction ? 5000 : 2600,
        closeButton: Boolean(item.onAction),
        icon: item.icon && <Icon name={item.icon} size={16} />,
        position: item.compact ? "bottom-center" : undefined,
        unstyled: item.compact,
        className: item.compact ? "compact-undo-toast" : undefined,
        classNames: item.onAction && !item.compact ? INLINE_ACTION_CLASS_NAMES : undefined,
        onDismiss: dismiss,
        onAutoClose: dismiss,
        action:
          item.actionLabel && item.onAction
            ? {
                label: item.actionLabel,
                onClick: () => {
                  item.onAction?.();
                  dismiss();
                },
              }
            : undefined,
      });
    }
    previous.current = next;
  }, [items, onDismiss]);
  return null;
}
