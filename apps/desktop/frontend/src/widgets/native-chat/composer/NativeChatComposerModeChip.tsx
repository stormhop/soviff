import { X, type LucideIcon } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Hint } from "../../../shared/ui/Hint";

export function NativeChatComposerModeChip({ icon: Icon, label, exitLabel, onExit }: {
  icon: LucideIcon;
  label: string;
  exitLabel: string;
  onExit: () => void;
}) {
  return (
    <Hint label={exitLabel} side="top">
      <Button type="button" variant="secondary" size="xs" aria-label={exitLabel} onClick={onExit}>
        <Icon />
        <span data-composer-label>{label}</span>
        <X className="opacity-60" />
      </Button>
    </Hint>
  );
}
