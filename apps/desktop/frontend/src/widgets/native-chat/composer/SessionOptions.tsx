import { msg } from "../../../shared/i18n/use-translate";
import { useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { effortLabel } from "../../../entities/harness/model/types";
import { isCLIProvider } from "../../../entities/provider/model/types";
import { NativeChatSessionSpeedButton } from "./NativeChatSessionSpeedButton";
import { useNativeChatPickerFocusReturn } from "./native-chat-picker-focus-return";
import { modelPickerModels, modelSearchMatches, modelSearchTerms } from "./model/model-picker";
import type { NativeChatComposerProps } from "./model/types";

const NO_MODELS: string[] = [];
const SHORT_EFFORTS: Record<string, string> = { minimal: "Min", medium: "Med", xhigh: "XHigh" };

export function SessionOptions({
  provider,
  model,
  modelCatalog,
  loadingModels,
  supportedEfforts,
  effort,
  tiers,
  serviceTier,
  onChangeTier,
  onChangeEffort,
  onSelectModel,
  onOpenSettings,
  focusComposer,
  disabled = false,
  open,
  onOpenChange,
}: Pick<
  NativeChatComposerProps,
  | "provider"
  | "model"
  | "modelCatalog"
  | "loadingModels"
  | "supportedEfforts"
  | "effort"
  | "tiers"
  | "serviceTier"
  | "onChangeTier"
  | "onChangeEffort"
  | "onSelectModel"
  | "onOpenSettings"
> & {
  focusComposer: () => void;
  disabled?: boolean;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const focus = useNativeChatPickerFocusReturn(focusComposer);
  const catalogModels = modelCatalog?.models ?? NO_MODELS;
  const models = useMemo(
    () => model && !catalogModels.includes(model) ? [model, ...catalogModels] : catalogModels,
    [catalogModels, model],
  );
  const { older, hidden } = useMemo(
    () => modelPickerModels(models, provider?.kind, modelCatalog),
    [models, provider?.kind, modelCatalog],
  );
  const terms = modelSearchTerms(search);
  const currentLabel = modelCatalog?.modelOptions?.[model]?.displayName || model || provider?.name || msg("Select model");
  const needsSetup = provider && (!provider.ready || modelCatalog?.signInRequired);
  const showOlder = !terms.length && older.size > 0;
  const olderExpanded = expanded ?? older.has(model);
  const visibleModels = terms.length
    ? models.filter((id) => {
      const option = modelCatalog?.modelOptions?.[id];
      return modelSearchMatches(terms, [id, option?.displayName ?? "", option?.description ?? ""]);
    })
    : [
        ...models.filter((id) => (!hidden.has(id) || id === model) && !older.has(id)),
        ...(olderExpanded ? models.filter((id) => older.has(id)) : NO_MODELS),
      ];
  const activeSpeed = tiers.find((tier) => tier.id === serviceTier && tier.id !== "default");
  const optionLabel = [
    supportedEfforts.length && effort ? msg(SHORT_EFFORTS[effort] ?? effortLabel(effort)) : "",
    activeSpeed && msg(activeSpeed.name),
  ].filter(Boolean).join(" · ");

  function changeOpen(next: boolean) {
    onOpenChange(next);
    if (!next) {
      setSearch("");
      setExpanded(null);
    }
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={focus.triggerRef}
          type="button"
          variant="ghost"
          size="xs"
          disabled={disabled}
          aria-label={msg("Model")}
          className="max-w-72"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && !open) {
              event.preventDefault();
              changeOpen(true);
            }
          }}
        >
          <span data-composer-label className="flex min-w-0 items-center gap-1">
            <span className="truncate text-chat-foreground">{currentLabel}</span>
            {optionLabel && <span>{optionLabel}</span>}
            <ChevronDown className="size-3" />
          </span>
          <SlidersHorizontal data-composer-compact-icon className="hidden size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        collisionPadding={8}
        className="flex w-96 max-w-[var(--radix-popover-content-available-width)] flex-col rounded-lg p-0"
        onInteractOutside={focus.onInteractOutside}
        onCloseAutoFocus={focus.onCloseAutoFocus}
      >
        <Command
          surface="inline"
          density="menu"
          label={msg("Search models")}
          shouldFilter={false}
          defaultValue={model}
        >
          <CommandInput ref={inputRef} placeholder={msg("Search models…")} value={search} onValueChange={setSearch} />
          <CommandList
            animateHeight
            aria-busy={loadingModels}
            className="h-[min(var(--cmdk-list-height),233px,60vh)] max-h-[min(233px,60vh)]"
            onMouseDown={(event) => {
              event.preventDefault();
              inputRef.current?.focus();
            }}
          >
            {terms.length > 0 && !visibleModels.length && <CommandEmpty>{msg("No models match your search.")}</CommandEmpty>}
            <CommandGroup>
              {visibleModels.map((id) => {
                const option = modelCatalog?.modelOptions?.[id];
                const current = id === model;
                return (
                  <CommandItem
                    key={id}
                    value={id}
                    selection="palette"
                    aria-current={current || undefined}
                    onSelect={() => {
                      if (current) return;
                      focus.notePick();
                      onSelectModel(id);
                    }}
                  >
                    <div className="min-w-0 py-0.5">
                      <div>{option?.displayName || id}</div>
                      {option?.description && (
                        <div className="text-balance text-xs font-normal text-muted-foreground">
                          {option.description}
                        </div>
                      )}
                    </div>
                    <span className="ml-auto flex size-3.5 shrink-0 items-center justify-center">
                      {current && <Check className="size-3.5 text-muted-foreground" />}
                    </span>
                  </CommandItem>
                );
              })}
              {showOlder && (
                <CommandItem
                  value="__older_models__"
                  selection="palette"
                  aria-expanded={olderExpanded}
                  onSelect={() => setExpanded(!olderExpanded)}
                >
                  {msg("More models ({{count}})", { count: older.size })}
                  <ChevronRight className={`ml-auto size-3.5 text-muted-foreground transition-transform ${olderExpanded ? "rotate-90" : ""}`} />
                </CommandItem>
              )}
              {!terms.length && loadingModels && !catalogModels.length && (
                <CommandItem disabled>{msg("Loading models…")}</CommandItem>
              )}
              {!terms.length && provider && !needsSetup && !models.length && !loadingModels && isCLIProvider(provider) && (
                <CommandItem value="Default model" onSelect={() => onSelectModel("")}>{msg("Default model")}</CommandItem>
              )}
              {!terms.length && needsSetup && (
                <CommandItem
                  value={"Configure " + provider.name}
                  onSelect={() => {
                    changeOpen(false);
                    onOpenSettings?.(provider.id);
                  }}
                >{msg("Configure ")}{provider.name}…
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
        {(supportedEfforts.length > 0 || tiers.length > 0) && (
          <div className="flex flex-col gap-0.5 border-t border-border p-1">
            {supportedEfforts.length > 0 && (
              <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1 pl-2">
                <span className="text-xs text-muted-foreground">{msg("Effort")}</span>
                <ToggleGroup
                  type="single"
                  variant="segmented"
                  size="xs"
                  spacing={0.5}
                  role="radiogroup"
                  aria-label={msg("Reasoning effort")}
                  value={effort ?? ""}
                  className="-ml-2 flex-wrap"
                  onValueChange={(value) => {
                    const chosen = value || effort;
                    if (!chosen) return;
                    focus.notePick();
                    onChangeEffort?.(chosen);
                    changeOpen(false);
                  }}
                >
                  {supportedEfforts.map(({ reasoningEffort, description }) => (
                    <ToggleGroupItem
                      key={reasoningEffort}
                      value={reasoningEffort}
                      aria-label={msg(effortLabel(reasoningEffort))}
                      aria-description={description}
                    >
                      {msg(SHORT_EFFORTS[reasoningEffort] ?? effortLabel(reasoningEffort))}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            )}
            {tiers.some((tier) => tier.id !== "default") && (
              <div className="flex min-h-7 items-center justify-between gap-3 px-2 text-xs text-muted-foreground">
                <span>{provider?.kind === "claude" ? msg("Fast mode") : msg("Speed")}</span>
                <NativeChatSessionSpeedButton
                  label={msg("Speed")}
                  standard={tiers.find((tier) => tier.id === "default") ?? { id: "default", name: "Standard" }}
                  tiers={tiers.filter((tier) => tier.id !== "default")}
                  current={serviceTier || "default"}
                  disabled={disabled}
                  onSet={onChangeTier}
                />
              </div>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
