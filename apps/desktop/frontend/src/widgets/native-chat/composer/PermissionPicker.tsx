import { msg } from "../../../shared/i18n/use-translate";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/Icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PermissionChoiceRadioItem } from "./PermissionChoiceRadioItem";
import { approvalModeInfo, type ApprovalMode } from "../../../entities/harness/model/types";
import { useNativeChatPickerFocusReturn } from "./native-chat-picker-focus-return";

export function PermissionPicker({ mode, modes, onSelect, focusComposer, disabled = false }: {
  mode: ApprovalMode; modes: ApprovalMode[]; onSelect: (mode: ApprovalMode) => void; focusComposer: () => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const focus = useNativeChatPickerFocusReturn(focusComposer);
  const selected = approvalModeInfo(mode);
  return <DropdownMenu open={open} onOpenChange={setOpen}>
    <DropdownMenuTrigger asChild><Button ref={focus.triggerRef} type="button" variant="ghost" size="xs" disabled={disabled} aria-label={msg("Permissions: {{v0}}", { v0: selected.name })}>
      <span className={`flex min-w-0 items-center gap-1.5 ${mode === "full-access" ? "text-status-warning" : ""}`}>
        {selected.icon && <Icon name={selected.icon} className="size-3.5"/>}
        <span data-composer-label className="truncate">{selected.name}</span>
      </span><ChevronDown className="size-3"/>
    </Button></DropdownMenuTrigger>
    <DropdownMenuContent side="top" align="start" className="permissions-popover w-72 p-1" onInteractOutside={focus.onInteractOutside} onCloseAutoFocus={focus.onCloseAutoFocus}>
      <DropdownMenuRadioGroup value={mode}>
      {modes.map(key => {
        const info = approvalModeInfo(key);
        return <PermissionChoiceRadioItem key={key} value={key} description={info.desc} onSelect={() => { focus.notePick(); onSelect(key); }}>
          <span className={`flex min-w-0 items-center gap-1.5 ${key === "full-access" ? "text-status-warning" : ""}`}>
            {info.icon && <Icon name={info.icon} className="size-3.5"/>}{info.name}
          </span>
        </PermissionChoiceRadioItem>;
      })}</DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}
