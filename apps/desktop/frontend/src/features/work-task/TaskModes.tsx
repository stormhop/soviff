import type { LucideIcon } from "lucide-react";
import "./work-task.css";

export function TaskModes<T extends string>({ label, value, options, onChange, disabled }: {
  label: string;
  value: T;
  options: { id: T; label: string; icon: LucideIcon }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="task-modes" role="group" aria-label={label}>
      {options.map(({ id, label, icon: Icon }) => (
        <button key={id} type="button" aria-pressed={value === id} disabled={disabled} onClick={() => onChange(id)}>
          <Icon size={13} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
