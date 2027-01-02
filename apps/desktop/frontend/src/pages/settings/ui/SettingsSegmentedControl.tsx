import { MovingPill } from "../../../shared/ui/moving-pill";
import type { KeyboardEvent, ReactNode } from "react";
import { cn } from "../../../shared/lib/utils";

type Option<Value> = { value: Value; label: ReactNode; ariaLabel?: string; disabled?: boolean };
const steps: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function SettingsSegmentedControl<Value extends string | number>({ value, onChange, options, ariaLabel, ariaDescribedBy, wrap, size, equalWidth }: {
  value: Value;
  onChange: (value: Value) => void;
  options: readonly Option<Value>[];
  ariaLabel?: string;
  ariaDescribedBy?: string;
  wrap?: boolean;
  size?: "sm";
  equalWidth?: boolean;
}) {
  const enabled = options.filter((option) => !option.disabled);
  const entry = enabled.find((option) => option.value === value) ?? enabled[0];

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const radios = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=radio]:not([aria-disabled=true])")];
    const from = radios.indexOf(event.target as HTMLButtonElement);
    const to = event.key === "Home" ? 0 : event.key === "End" ? radios.length - 1 : from + steps[event.key];
    if (from < 0 || Number.isNaN(to)) return;
    event.preventDefault();
    const next = radios.at(to % radios.length);
    next?.focus();
    next?.click();
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      className={cn("pill-host inline-flex gap-(--navigation-gap) rounded-panel bg-muted p-0.5", wrap && "flex-wrap", equalWidth && "flex w-full")}
      onKeyDown={navigate}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-label={option.ariaLabel}
          aria-checked={option.value === value}
          aria-disabled={option.disabled}
          tabIndex={option === entry ? 0 : -1}
          onClick={() => !option.disabled && option.value !== value && onChange(option.value)}
          className={cn("rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-checked:bg-accent aria-checked:font-medium aria-checked:text-accent-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-50", size ? "px-2.5 py-0.5 text-xs" : "px-3 py-1 text-sm", equalWidth && "flex-1")}
        >
          {option.label}
        </button>
      ))}
      <MovingPill selector=':scope > [aria-checked="true"]' watch="aria-checked" />
    </div>
  );
}
