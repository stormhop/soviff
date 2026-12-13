import { msg } from "../../shared/i18n/use-translate";
import { ChevronLeft, CornerDownLeft, Loader2 } from "lucide-react";

type OnboardingFooterProps = {
  onSkipStep?: () => void;
  stepIndex: number;
  onBack: () => void;
  showPrimary: boolean;
  primaryBusy: boolean;
  primaryLabel: string;
  shortcutModifierLabel: string;
  onPrimary: () => void;
};

export function OnboardingFooter({
  onSkipStep,
  stepIndex,
  onBack,
  showPrimary,
  primaryBusy,
  primaryLabel,
  shortcutModifierLabel,
  onPrimary,
}: OnboardingFooterProps): React.JSX.Element {
  return (
    <footer className="ob-footer">
      {stepIndex > 0 && (
        <button
          className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/60 px-3 py-2 text-sm text-foreground hover:bg-muted disabled:opacity-60"
          disabled={primaryBusy}
          onClick={onBack}
        >
          <ChevronLeft className="size-4" />{msg("Back")}</button>
      )}
      <small>{msg("Step {{step}} of 5", { step: stepIndex + 1 })}</small>
      {onSkipStep && <button disabled={primaryBusy} onClick={onSkipStep}>{stepIndex === 2 ? msg("Skip") : msg("Later")}</button>}
      {showPrimary && (
        <button
          className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-5 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
          aria-busy={primaryBusy}
          disabled={primaryBusy}
          onClick={onPrimary}
        >
          {primaryBusy ? <Loader2 className="size-4 animate-spin" /> : null}
          {primaryLabel}
          <span
            aria-hidden="true"
            className="ml-1 inline-flex items-center gap-0.5 rounded border border-primary-foreground/20 px-1.5 py-0.5 text-3xs font-medium leading-none text-current/80"
          >
            <span>{shortcutModifierLabel}</span>
            <CornerDownLeft className="size-3" />
          </span>
        </button>
      )}
    </footer>
  );
}
