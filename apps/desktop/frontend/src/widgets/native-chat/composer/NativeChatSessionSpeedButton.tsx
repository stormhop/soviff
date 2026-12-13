import { ChevronDown } from 'lucide-react'
import { Hint } from '@/components/ui/Hint'
import { SwitchIndicator } from '@/components/ui/switch'
import { Toggle, toggleVariants } from '@/components/ui/toggle'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { ServiceTier } from "../../../shared/api/query-client";
import { msg } from "../../../shared/i18n/use-translate";

function isFastServiceTier(tier: ServiceTier) {
  return tier.id.toLowerCase() === "fast" || tier.name.toLowerCase() === "fast";
}

export function NativeChatSessionSpeedButton(props: {
  label: string
  standard: ServiceTier
  tiers: ServiceTier[]
  current: string | undefined
  disabled: boolean
  onSet: (value: string) => void
}): React.JSX.Element {
  const { label, standard, tiers, current, disabled, onSet } = props
  const picked = tiers.find((choice) => choice.id === current)

  const shown = picked ?? (current === standard.id ? standard : undefined)
  const nameOf = (choice: ServiceTier) =>
    msg(choice.name)

  const only = tiers.length === 1 && isFastServiceTier(tiers[0]) ? tiers[0] : undefined
  if (only) {
    return (
      <Hint label={only.description}>
        <Toggle
          size="xs"
          className="h-5 gap-1.5 px-0.5 text-2xs text-muted-foreground hover:text-foreground data-[state=on]:bg-transparent data-[state=on]:text-primary"
          aria-label={nameOf(only)}
          pressed={Boolean(picked)}
          disabled={disabled}
          onPressedChange={(pressed) => onSet(pressed ? only.id : standard.id)}
        >
          {msg("Fast mode")}
          <SwitchIndicator checked={Boolean(picked)} size="compact" />
        </Toggle>
      </Hint>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={shown ? `${label}: ${nameOf(shown)}` : label}

          data-pressed={Boolean(picked && isFastServiceTier(picked))}
          className={toggleVariants({ variant: 'chip', size: 'xs' })}
        >
          {shown ? nameOf(shown) : label}
          <ChevronDown className="size-3 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="min-w-56">
        <DropdownMenuRadioGroup aria-label={label} value={shown?.id ?? ''} onValueChange={onSet}>
          {[standard, ...tiers].map((choice) => (
            <DropdownMenuRadioItem key={choice.id} value={choice.id}>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span>{nameOf(choice)}</span>
                {choice.description ? (
                  <span className="text-xs text-muted-foreground">{choice.description}</span>
                ) : null}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
