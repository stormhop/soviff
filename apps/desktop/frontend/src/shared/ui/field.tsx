import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/utils";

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
