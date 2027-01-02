import type { ComponentProps, ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "../lib/utils";
import { focusRing, icons, invalid } from "./overlay";

export function FieldLabel({ className, required, children, ...props }: ComponentProps<"span"> & { required?: boolean }) {
  return (
    <span className={cn("text-xs font-medium", className)} {...props}>
      {children}
      {required && <span className="text-destructive"> *</span>}
    </span>
  );
}

export function Field({ label, required, className, children }: { label: ReactNode; required?: boolean; className?: string; children: ReactNode }) {
  return (
    <label className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <FieldLabel required={required}>{label}</FieldLabel>
      {children}
    </label>
  );
}

export function FieldTrigger({ className, placeholder, icon, children, ...props }: Omit<ComponentProps<"button">, "placeholder"> & { placeholder?: boolean; icon?: ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        "flex min-h-7.5 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-transparent bg-control px-2.5 text-left text-ui hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-50",
        focusRing, invalid, icons, className,
      )}
      {...props}
    >
      <span className={cn("min-w-0 flex-1 truncate", placeholder && "text-muted-foreground")}>{children}</span>
      <span className="grid shrink-0 text-muted-foreground">{icon ?? <ChevronDown />}</span>
    </button>
  );
}
