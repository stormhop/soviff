import { Button } from "../../../shared/ui/button";

export function NativeChatQuestionConfirmButton({ label, answered, enterHint, disabled, onConfirm }: {
  label: string;
  answered: boolean;
  enterHint: boolean;
  disabled: boolean;
  onConfirm: () => void;
}) {
  return (
    <Button type="button" size="sm" variant={answered ? "default" : "outline"} className="min-w-23" disabled={disabled} onClick={onConfirm}>
      {label}
      {enterHint && <kbd aria-hidden className="font-sans text-2xs opacity-70">↵</kbd>}
    </Button>
  );
}
