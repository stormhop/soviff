import type { ComponentProps, ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import * as Radix from "radix-ui/select";
import { cn } from "../lib/utils";
import { useMenuBounds } from "./menu-surface";
import { floating, focusRing, icons, invalid, popIn } from "./overlay";
import { usePortalContainer } from "./portal-container-context";

const heights = { default: "h-7.5", sm: "h-[26px]", xs: "h-7 gap-1 px-2 text-xs" };
type Size = keyof typeof heights;

export const Select = Radix.Root;

export function SelectValue(props: ComponentProps<typeof Radix.Value>) {
  return <Radix.Value data-slot="select-value" {...props} />;
}

export function SelectTrigger({ className, size = "default", children, ...props }: ComponentProps<typeof Radix.Trigger> & { size?: Size }) {
  return (
    <Radix.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "flex w-fit items-center justify-between gap-2 rounded-md border border-transparent bg-control px-2.5 text-ui whitespace-nowrap hover:bg-control-hover data-[state=open]:bg-control-hover disabled:cursor-not-allowed disabled:opacity-50 data-[placeholder]:text-muted-foreground",
        "*:data-[slot=select-value]:flex *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 *:data-[slot=select-value]:truncate",
        focusRing, invalid, icons, heights[size], className,
      )}
      {...props}
    >
      {children}
      <Radix.Icon asChild><ChevronDown className="size-4 text-muted-foreground" /></Radix.Icon>
    </Radix.Trigger>
  );
}

export function SelectContent({ className, children, portalContainer, ...props }: ComponentProps<typeof Radix.Content> & { portalContainer?: HTMLElement | null }) {
  return (
    <Radix.Portal container={usePortalContainer(portalContainer) ?? undefined}>
      <Radix.Content
        position="popper"
        align="start"
        sideOffset={4}
        {...useMenuBounds()}
        data-slot="select-content"
        className={cn(floating, "menu-list-bounds z-[70] w-(--radix-select-trigger-width) overflow-hidden [--menu-min-width:8rem]", popIn, className)}
        onCloseAutoFocus={(event) => {
          if (document.activeElement?.matches("input, textarea, [contenteditable=true]")) event.preventDefault();
        }}
        {...props}
      >
        <Radix.Viewport className="select-viewport scrollbar-sleek w-full overscroll-none p-1">{children}</Radix.Viewport>
      </Radix.Content>
    </Radix.Portal>
  );
}

export function SelectItem({ className, children, description, ...props }: ComponentProps<typeof Radix.Item> & { description?: ReactNode }) {
  return (
    <Radix.Item
      data-slot="select-item"
      className={cn(
        "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-ui outline-hidden select-none focus:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        "[&>div>span]:flex [&>div>span]:items-center [&>div>span]:gap-2",
        icons, className,
      )}
      {...props}
    >
      <div className="min-w-0 flex-1">
        <Radix.ItemText>{children}</Radix.ItemText>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      <span className="size-4 shrink-0"><Radix.ItemIndicator><Check /></Radix.ItemIndicator></span>
    </Radix.Item>
  );
}

export function SelectField({
  value, onValueChange, options, placeholder, required, disabled, contentClassName, ...trigger
}: Pick<ComponentProps<typeof SelectTrigger>, "aria-label" | "className" | "size"> & {
  value: string | number;
  onValueChange: (value: string) => void;
  options: { value: string | number; label: ReactNode }[];
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  contentClassName?: string;
}) {
  const encode = (value: string | number) => required ? String(value) : "/" + value;
  const blank = value === "" && !options.some((option) => option.value === "");
  return (
    <Select value={blank ? "" : encode(value)} required={required} disabled={disabled}
      onValueChange={(next) => onValueChange(required ? next : next.slice(1))}>
      <SelectTrigger {...trigger}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent className={contentClassName}>
        {options.map((option) => (
          <SelectItem key={option.value} value={encode(option.value)}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
