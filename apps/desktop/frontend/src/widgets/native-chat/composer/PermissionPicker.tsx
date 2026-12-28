import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/Icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { approvalModeInfo, type ApprovalMode, type ModeProvider } from "../../../entities/harness/model/types";
import { usePickerFocus } from "./picker-focus";

export function PermissionPicker({ mode, modes, provider, onSelect, focusComposer, disabled = false }: {
  mode: ApprovalMode; modes: ApprovalMode[]; provider?: ModeProvider | null; onSelect: (mode: ApprovalMode) => void; focusComposer: () => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const focus = usePickerFocus(focusComposer);
  const selected = approvalModeInfo(mode, provider);
  const menuModes = modes.filter((key) => key !== "own");
  return <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <Button
            ref={focus.triggerRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-(--workspace-sub) pointer-coarse:size-11"
            disabled={disabled}
            aria-label={msg("Permissions: {{v0}}", { v0: selected.name })}
          >
            {selected.icon
              ? <Icon name={selected.icon} className="size-4" aria-hidden />
              : <Settings2 className="size-4" aria-hidden />}
          </Button>
        </DropdownMenuTrigger>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} collisionPadding={8} className="max-w-(--radix-tooltip-content-available-width)">
        <span className="block max-w-72 break-words">{selected.name}</span>
        {mode === "own" && <span className="block max-w-72 break-words opacity-70">{selected.desc}</span>}
      </TooltipContent>
    </Tooltip>
    <DropdownMenuContent side="top" align="start" collisionPadding={8} className="permissions-popover w-72 max-w-(--radix-dropdown-menu-content-available-width)" onInteractOutside={focus.onInteractOutside} onCloseAutoFocus={focus.onCloseAutoFocus}>
      <DropdownMenuRadioGroup aria-label={msg("Permissions")} value={mode}>
      {menuModes.map(key => {
        const info = approvalModeInfo(key, provider);
        return <DropdownMenuRadioItem key={key} value={key} aria-label={info.name} aria-description={info.desc} disabled={disabled} onSelect={() => { focus.notePick(); onSelect(key); }}>
          <div className="min-w-0">
            <span className={`flex items-center gap-1.5 ${key === "full-access" ? "text-status-warning" : ""}`}>
              {info.icon && <Icon name={info.icon} className="size-3.5 shrink-0" aria-hidden />}
              {info.name}
            </span>
            <p className="mt-0.5 text-xs text-muted-foreground">{info.desc}</p>
          </div>
        </DropdownMenuRadioItem>;
      })}</DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}
