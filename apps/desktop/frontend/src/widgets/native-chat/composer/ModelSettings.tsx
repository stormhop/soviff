import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { effortLabel, shortEffortLabel } from "../../../entities/harness/model/types";
import type { ReasoningOption, ServiceTier } from "../../../shared/api/query-client";
import { msg, t } from "../../../shared/i18n/use-translate";
import { Hint } from "../../../shared/ui/Hint";
import { NativeChatSessionSpeedButton } from "./NativeChatSessionSpeedButton";
import "./session-options.css";

type Props = {
  efforts: ReasoningOption[];
  effort?: string;
  onEffort: (value: string) => void;
  tiers: ServiceTier[];
  tier?: string;
  onTier: (value: string) => void;
  disabled?: boolean;
};

export function ModelSettings({ efforts, effort, onEffort, tiers, tier, onTier, disabled }: Props) {
  const speeds = tiers.filter((item) => item.id !== "default");
  if (!efforts.length && !speeds.length) return null;
  const inline = !speeds.length && efforts.length <= 4;
  return (
    <div className="session-model-settings" data-inline={inline}>
      <div className="flex items-center justify-between gap-2">
        <span>{efforts.length ? t("modelPicker.depth", "Effort") : msg("Speed")}</span>
        {speeds.length > 0 && (
          <NativeChatSessionSpeedButton
            label={msg("Speed")}
            standard={tiers.find((item) => item.id === "default") ?? { id: "default", name: "Standard" }}
            tiers={speeds}
            current={tier || "default"}
            disabled={!!disabled}
            onSet={onTier}
          />
        )}
      </div>
      {efforts.length > 0 && (
        <ToggleGroup
          className="session-model-efforts"
          type="single"
          size="xs"
          spacing={0.5}
          role="radiogroup"
          aria-label={msg("Reasoning effort")}
          value={effort ?? ""}
          disabled={disabled}
          onValueChange={(value) => {
            const next = value || effort;
            if (next) onEffort(next);
          }}
        >
          {efforts.map(({ reasoningEffort: value, description }) => {
            const name = effortLabel(value);
            const short = shortEffortLabel(value);
            return (
              <Hint key={value} label={description || name}>
                <ToggleGroupItem value={value} aria-label={name} aria-description={description}>
                  <span>{efforts.length > 5 ? t("modelPicker." + value, short) : short}</span>
                </ToggleGroupItem>
              </Hint>
            );
          })}
        </ToggleGroup>
      )}
    </div>
  );
}
