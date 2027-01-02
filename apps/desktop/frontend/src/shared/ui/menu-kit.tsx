import { createContext, useContext, type ComponentProps } from "react";
import { Check, ChevronRight } from "lucide-react";
import type * as Dropdown from "radix-ui/dropdown-menu";
import { cn } from "../lib/utils";
import { escapeOutsideIme } from "../lib/ime";
import { MENU_SCROLL_CLASS, MENU_SURFACE_CLASS, useMenuBounds } from "./menu-surface";
import { popIn, undraggable } from "./overlay";
import { PortalContainerContext, usePortalContainer } from "./portal-container-context";
import { useWheelHighlight } from "./use-wheel-highlight";

type Kit = Omit<typeof Dropdown, "createDropdownMenuScope">;
type Density = "default" | "compact";
type Tone = "default" | "destructive" | "launch" | "account-row-action";
type Surface = { density?: Density; variant?: "default" | "picker"; animation?: "none"; portalContainer?: HTMLElement | null; onOpenAutoFocus?: (event: Event) => void };

const Compact = createContext(false);

const row = [
  "relative flex cursor-default items-center gap-2 rounded-md px-2.5 text-ui leading-4 outline-hidden select-none",
  "focus:bg-accent data-[state=open]:bg-accent data-[current=true]:bg-accent",
  "data-[disabled]:pointer-events-none data-[disabled]:opacity-40 aria-disabled:opacity-40",
  "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg]:stroke-[1.5] [&_svg:not([class*='size-'])]:size-[15px] [&_svg:not([class*='text-'])]:text-muted-foreground",
];
const tones: Record<Tone, string> = {
  default: "",
  destructive: "text-destructive focus:bg-destructive/10 dark:focus:bg-destructive/20 [&>svg]:text-current!",
  launch: "min-h-9 rounded-control px-2 font-medium",
  "account-row-action": "gap-1 text-xs font-medium focus:bg-transparent",
};
const triggers = {
  default: "",
  "launch-row": "gap-0 rounded-control p-0 text-xs font-medium focus-within:bg-accent",
  "header-chip": "h-[22px] shrink-0 gap-1 px-1.5 py-0 text-2xs font-medium whitespace-nowrap text-muted-foreground hover:bg-accent hover:text-foreground",
};

export function createMenuKit(name: "dropdown-menu" | "context-menu", kit: Kit) {
  const slot = (part: string) => `${name}-${part}`;
  const useRow = () => cn(row, useContext(Compact) ? "py-1" : "py-[5px]");

  function surface<P extends ComponentProps<typeof Dropdown.Content>>(part: string, Panel: React.ComponentType<P>) {
    return function MenuSurface({ className, style, density, variant, animation, portalContainer, ref, ...props }: P & Surface) {
      const container = usePortalContainer(portalContainer);
      const inherited = useContext(Compact);
      const highlight = useWheelHighlight(ref);
      const panel = {
        sideOffset: part === "content" ? 4 : undefined,
        ...useMenuBounds(),
        ...props,
        ref: highlight,
        "data-slot": slot(part),
        onEscapeKeyDown: escapeOutsideIme(props.onEscapeKeyDown),
        style: undraggable(style),
        className: cn(
          "menu-list-bounds z-[70] data-[state=closed]:pointer-events-none",
          MENU_SCROLL_CLASS,
          MENU_SURFACE_CLASS,
          variant === "picker" && "p-0",
          animation !== "none" && popIn,
          className,
        ),
      } as unknown as P;
      return (
        <PortalContainerContext value={container}>
          <Compact value={density ? density === "compact" : inherited}>
            <kit.Portal container={container ?? undefined}>
              <Panel {...panel} />
            </kit.Portal>
          </Compact>
        </PortalContainerContext>
      );
    };
  }

  function Item({ className, variant = "default", ...props }: ComponentProps<typeof Dropdown.Item> & { variant?: Tone }) {
    return <kit.Item data-slot={slot("item")} data-variant={variant} className={cn(useRow(), tones[variant], className)} {...props} />;
  }

  const mark = (icon: React.ReactNode) => (
    <span className="absolute left-2.5 grid size-3.5 place-items-center">
      <kit.ItemIndicator>{icon}</kit.ItemIndicator>
    </span>
  );

  function CheckboxItem({ className, children, ...props }: ComponentProps<typeof Dropdown.CheckboxItem>) {
    return (
      <kit.CheckboxItem data-slot={slot("checkbox-item")} className={cn(useRow(), "pl-8", className)} {...props}>
        {mark(<Check className="size-3.5" />)}
        {children}
      </kit.CheckboxItem>
    );
  }

  function RadioItem({ className, children, indicator, ...props }: ComponentProps<typeof Dropdown.RadioItem> & { indicator?: "dot" | "check" | "check-end" }) {
    return (
      <kit.RadioItem data-slot={slot("radio-item")} className={cn(useRow(), indicator !== "check-end" && "pl-8", className)} {...props}>
        {indicator !== "check-end" && mark(indicator === "check" ? <Check className="size-3.5" /> : <span className="block size-1.5 rounded-full bg-muted-foreground" />)}
        {children}
        {indicator === "check-end" && <kit.ItemIndicator className="ml-auto shrink-0"><Check className="size-4 text-foreground" /></kit.ItemIndicator>}
      </kit.RadioItem>
    );
  }

  function SubTrigger({ className, children, hideChevron, variant = "default", ...props }: ComponentProps<typeof Dropdown.SubTrigger> & {
    hideChevron?: boolean;
    variant?: keyof typeof triggers;
  }) {
    return (
      <kit.SubTrigger data-slot={slot("sub-trigger")} className={cn(useRow(), triggers[variant], className)} {...props}>
        {children}
        {!hideChevron && <ChevronRight className="ml-auto size-3.5" />}
      </kit.SubTrigger>
    );
  }

  function Label({ className, ...props }: ComponentProps<typeof Dropdown.Label>) {
    return <kit.Label data-slot={slot("label")} className={cn("px-2.5 pt-1.5 pb-1 text-2xs font-semibold text-muted-foreground", className)} {...props} />;
  }

  function Separator({ className, ...props }: ComponentProps<typeof Dropdown.Separator>) {
    return <kit.Separator data-slot={slot("separator")} className={cn("-mx-1 my-1.5 h-px bg-menu-separator", className)} {...props} />;
  }

  return {
    Content: surface("content", kit.Content),
    SubContent: surface("sub-content", kit.SubContent),
    Item,
    CheckboxItem,
    RadioItem,
    SubTrigger,
    Label,
    Separator,
  };
}
