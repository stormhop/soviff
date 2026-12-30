import { ChevronLeft, LoaderCircle } from "lucide-react";
import { msg } from "../../shared/i18n/use-translate";
import { Button } from "../../shared/ui/button";
import { ButtonKeyHint } from "../../shared/ui/ButtonKeyHint";

export function OnboardingFooter({ stepIndex, stepCount, onBack, onSkipStep, showPrimary, primaryBusy, primaryLabel, shortcutModifierLabel, onPrimary }: {
  stepIndex: number;
  stepCount: number;
  onBack: () => void;
  onSkipStep?: () => void;
  showPrimary: boolean;
  primaryBusy: boolean;
  primaryLabel: string;
  shortcutModifierLabel: string;
  onPrimary: () => void;
}) {
  return (
    <footer className="ob-footer">
      {stepIndex > 0 && (
        <Button variant="outline" size="sm" disabled={primaryBusy} onClick={onBack}>
          <ChevronLeft />
          {msg("Back")}
        </Button>
      )}
      <small>{msg("Step {{step}} of {{count}}", { step: stepIndex + 1, count: stepCount })}</small>
      {onSkipStep && <button disabled={primaryBusy} onClick={onSkipStep}>{stepIndex === 2 ? msg("Skip") : msg("Later")}</button>}
      {showPrimary && (
        <Button size="sm" aria-busy={primaryBusy} disabled={primaryBusy} onClick={onPrimary}>
          {primaryBusy && <LoaderCircle className="animate-spin" />}
          {primaryLabel}
          <ButtonKeyHint modifierLabel={shortcutModifierLabel} />
        </Button>
      )}
    </footer>
  );
}
