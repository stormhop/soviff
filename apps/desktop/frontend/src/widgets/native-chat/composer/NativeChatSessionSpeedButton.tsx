import { ChevronDown } from "lucide-react";
import type { ServiceTier } from "../../../shared/api/query-client";
import { msg } from "../../../shared/i18n/use-translate";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../../../shared/ui/dropdown-menu";
import { Hint } from "../../../shared/ui/Hint";
import { SwitchIndicator } from "../../../shared/ui/switch";
import { Toggle, toggleVariants } from "../../../shared/ui/toggle";

const isFast = ({ id, name }: ServiceTier) => [id, name].some((text) => text.toLowerCase() === "fast");

export function NativeChatSessionSpeedButton({ label, standard, tiers, current, disabled, onSet }: {
  label: string;
  standard: ServiceTier;
  tiers: ServiceTier[];
  current: string | undefined;
  disabled: boolean;
  onSet: (value: string) => void;
}) {
  const extra = tiers.find((tier) => tier.id === current);
  if (tiers.length === 1 && isFast(tiers[0])) {
    const [fast] = tiers;
    return (
      <Hint label={fast.description}>
        <Toggle size="xs" className="px-0.5 text-2xs text-muted-foreground data-[state=on]:bg-transparent data-[state=on]:text-primary" aria-label={msg(fast.name)} pressed={!!extra} disabled={disabled} onPressedChange={(on) => onSet(on ? fast.id : standard.id)}>
          {msg("Fast mode")}
          <SwitchIndicator checked={!!extra} size="compact" />
        </Toggle>
      </Hint>
    );
  }
  const choices = [standard, ...tiers];
  const selected = choices.find((tier) => tier.id === current);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button type="button" className={toggleVariants({ variant: "chip", size: "xs" })} data-pressed={!!extra && isFast(extra)} aria-label={selected ? `${label}: ${msg(selected.name)}` : label}>
          {selected ? msg(selected.name) : label}
          <ChevronDown className="size-3 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuRadioGroup aria-label={label} value={selected?.id ?? ""} onValueChange={onSet}>
          {choices.map((tier) => (
            <DropdownMenuRadioItem key={tier.id} value={tier.id}>
              <div>
                {msg(tier.name)}
                {tier.description && <p className="mt-0.5 text-xs text-muted-foreground">{tier.description}</p>}
              </div>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
