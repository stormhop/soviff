import { createContext, useContext, type ComponentProps } from "react";
import * as Radix from "radix-ui/tabs";
import { cn } from "../lib/utils";
import { focusRing, icons } from "./overlay";

type Look = "boxed" | "line" | "header";
const Style = createContext<Look>("boxed");
const lists = { boxed: "h-9 gap-(--navigation-gap) rounded-lg bg-muted p-[3px]", line: "h-7 gap-1", header: "h-full gap-4" };
const tabs = {
  boxed: "h-full flex-1 px-2 text-sm font-medium data-[state=active]:bg-background data-[state=active]:shadow-sm",
  line: "h-full flex-1 px-2 text-xs font-medium",
  header: "h-full text-xs data-[state=active]:font-medium",
};
const underline = "after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 data-[state=active]:after:bg-foreground";

export function Tabs({ className, ...props }: ComponentProps<typeof Radix.Root>) {
  return <Radix.Root data-slot="tabs" className={cn("flex flex-col gap-2", className)} {...props} />;
}

export function TabsList({ className, variant, size, ...props }: ComponentProps<typeof Radix.List> & { variant?: "line"; size?: "sm" | "header" }) {
  const look = size === "header" ? "header" : variant ?? "boxed";
  return (
    <Style value={look}>
      <Radix.List data-slot="tabs-list" className={cn("inline-flex w-fit items-center text-muted-foreground", lists[look], className)} {...props} />
    </Style>
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof Radix.Trigger>) {
  const look = useContext(Style);
  return (
    <Radix.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative inline-flex items-center justify-center gap-1.5 rounded-md whitespace-nowrap hover:text-foreground disabled:pointer-events-none disabled:opacity-50 data-[state=active]:text-foreground",
        focusRing, icons, tabs[look], look !== "boxed" && underline, className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof Radix.Content>) {
  return <Radix.Content data-slot="tabs-content" className={cn("flex-1 outline-none", className)} {...props} />;
}
