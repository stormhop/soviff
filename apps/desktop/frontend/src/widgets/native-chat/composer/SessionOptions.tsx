import { NativeChatSessionSpeedButton } from "./NativeChatSessionSpeedButton";
import { useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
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
import { AgentIcon } from "@/components/ui/agent-icon";
import { effortLabel } from "../../../entities/harness/model/types";
import { isAntigravity, isCLIProvider } from "../../../entities/provider/model/types";
import { useNativeChatPickerFocusReturn } from "./native-chat-picker-focus-return";
import { modelPickerModels } from "./model/model-picker";
import type { NativeChatComposerProps } from "./model/types";

export function SessionOptions({
  providers,
  providerId,
  model,
  modelCatalog,
  supportedEfforts,
  effort,
  tiers,
  serviceTier,
  onChangeTier,
  onChangeEffort,
  onSelectModel,
  onOpenSettings,
  focusComposer,
}: Pick<
  NativeChatComposerProps,
  | "providers"
  | "providerId"
  | "model"
  | "modelCatalog"
  | "supportedEfforts"
  | "effort"
  | "tiers"
  | "serviceTier"
  | "onChangeTier"
  | "onChangeEffort"
  | "onSelectModel"
  | "onOpenSettings"
> & { focusComposer: () => void }) {
  const [open, setOpen] = useState(false);
  const [showOther, setShowOther] = useState(false);
  const [search, setSearch] = useState("");
  const focus = useNativeChatPickerFocusReturn(focusComposer);
  const provider = providers.find((p) => p.id === providerId);
  const pickerModels = modelPickerModels(
    providers,
    modelCatalog.modelsByProvider,
    providerId,
    modelCatalog.catalogs[providerId]?.defaultModel,
  );
  const {
    visibleProviders,
    activeProvider,
    activeModels,
    featuredModels,
    allModels,
    otherModels: remaining,
  } = pickerModels;
  const otherCount = remaining.filter((entry) => entry.provider.id === activeProvider?.id).length;
  const defaultProviders = visibleProviders.filter(
    (p) =>
      p.id !== activeProvider?.id &&
      p.ready &&
      isCLIProvider(p) &&
      !modelCatalog.modelsByProvider[p.id]?.length &&
      !p.model,
  );
  const label = model || provider?.model || provider?.name || "Select model";
  const selectedCatalog = modelCatalog.catalogs[providerId];
  const selectedModelOptions = selectedCatalog?.modelOptions?.[model];
  const currentLabel = selectedModelOptions?.displayName || label;
  function pick(apply: () => void) {
    focus.notePick();
    apply();
    setOpen(false);
    setShowOther(false);
    setSearch("");
  }
  function modelLabel(providerId: string, id: string) {
    return modelCatalog.catalogs[providerId]?.modelOptions?.[id]?.displayName || id;
  }
  function modelDescription(providerId: string, id: string) {
    return modelCatalog.catalogs[providerId]?.modelOptions?.[id]?.description;
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setShowOther(
          next && remaining.some((entry) => entry.provider.id === providerId && entry.id === model),
        );
        setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={focus.triggerRef}
          type="button"
          variant="ghost"
          size="xs"
          aria-label="Model"
          className="max-w-72"
        >
          <span data-composer-label className="flex min-w-0 items-center gap-1">
            <span className="truncate text-chat-foreground">{currentLabel}</span>
            {!!supportedEfforts.length && effort && <span>{effortLabel(effort)}</span>}
            <ChevronDown className="size-3" />
          </span>
          <SlidersHorizontal data-composer-compact-icon className="hidden size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="w-[min(24rem,calc(100vw-16px))] rounded-lg p-0"
        onInteractOutside={focus.onInteractOutside}
        onCloseAutoFocus={focus.onCloseAutoFocus}
      >
        <Command
          surface="inline"
          density="model"
          className="[&_[data-cmdk-input-wrapper]]:!h-[41px] [&_[cmdk-list]]:px-[5px] [&_[cmdk-list]]:py-1 [&_[cmdk-item]]:!h-auto [&_[cmdk-item]]:min-h-0 [&_[cmdk-item]]:items-start [&_[cmdk-item]]:rounded-lg [&_[cmdk-item]]:border [&_[cmdk-item]]:border-transparent [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-[7px] [&_[cmdk-item][data-selected=true]]:border-border [&_[cmdk-item][data-selected=true]]:bg-accent"
        >
          <CommandInput placeholder="Search models" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-[min(23rem,60vh)]">
            <CommandEmpty>No models match your search.</CommandEmpty>
            {!showOther && !search && (
              <>
                {activeProvider && (
                  <CommandGroup>
                    {featuredModels.map((id) => {
                      const title = modelLabel(activeProvider.id, id);
                      const description = modelDescription(activeProvider.id, id);
                      const selected = activeProvider.id === providerId && id === model;
                      return (
                        <CommandItem
                          key={activeProvider.id + ":" + id}
                          value={title + " " + id}
                          onSelect={() => pick(() => onSelectModel(activeProvider.id, id))}
                          className="!h-auto items-start"
                        >
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span>{title}</span>
                            {description && (
                              <span className="whitespace-normal text-xs leading-4 text-muted-foreground">
                                {description}
                              </span>
                            )}
                          </span>
                          {selected && <Check className="ml-auto mt-0.5 size-4 shrink-0" />}
                        </CommandItem>
                      );
                    })}
                    {!featuredModels.length && modelCatalog.loadingModels[activeProvider.id] && (
                      <CommandItem disabled>Loading models…</CommandItem>
                    )}
                  </CommandGroup>
                )}
                {(remaining.length > 0 || defaultProviders.length > 0) && (
                  <CommandGroup>
                    <CommandItem
                      value="Other models"
                      onSelect={() => {
                        setSearch("");
                        setShowOther(true);
                      }}
                    >
                      <span>{otherCount ? `Other models (${otherCount})` : "Other agents"}</span>
                      <ChevronRight className="ml-auto size-4" />
                    </CommandItem>
                  </CommandGroup>
                )}
                {activeProvider &&
                  !activeModels.length &&
                  !modelCatalog.loadingModels[activeProvider.id] &&
                  isCLIProvider(activeProvider) && (
                    <CommandGroup>
                      <CommandItem
                        value={activeProvider.id + " default"}
                        onSelect={() => pick(() => onSelectModel(activeProvider.id, ""))}
                      >
                        Default model
                      </CommandItem>
                    </CommandGroup>
                  )}
                {visibleProviders
                  .filter((p) => !p.ready || modelCatalog.modelAuthNeeded[p.id])
                  .map((p) => (
                    <CommandGroup key={p.id}>
                      <CommandItem
                        value={"Configure " + p.name}
                        onSelect={() => {
                          setOpen(false);
                          onOpenSettings?.(p.id);
                        }}
                      >
                        Configure {p.name}…
                      </CommandItem>
                    </CommandGroup>
                  ))}
              </>
            )}
            {(showOther || search) && (
              <>
                {showOther && (
                  <CommandGroup>
                    <CommandItem value="Back to featured models" onSelect={() => setShowOther(false)}>
                      <ChevronLeft className="-ml-1 size-4" />
                      <span>Back to featured models</span>
                    </CommandItem>
                  </CommandGroup>
                )}
                {visibleProviders.map((p) => {
                  const entries = (showOther ? remaining : allModels).filter(
                    (entry) => entry.provider.id === p.id,
                  );
                  if (!entries.length) return null;
                  return (
                    <CommandGroup
                      key={p.id}
                      heading={
                        <span className="flex items-center gap-1">
                          <AgentIcon agent={isAntigravity(p) ? "antigravity" : p.kind} />
                          {p.name}
                        </span>
                      }
                    >
                      {entries.map(({ id }) => {
                        const title = modelLabel(p.id, id);
                        const description = modelDescription(p.id, id);
                        const selected = p.id === providerId && id === model;
                        return (
                          <CommandItem
                            key={p.id + ":" + id}
                            value={p.name + " " + title + " " + id}
                            onSelect={() => pick(() => onSelectModel(p.id, id))}
                            className="!h-auto items-start"
                          >
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span>{title}</span>
                              {description && (
                                <span className="whitespace-normal text-xs leading-4 text-muted-foreground">
                                  {description}
                                </span>
                              )}
                            </span>
                            {selected && <Check className="ml-auto mt-0.5 size-4 shrink-0" />}
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  );
                })}
                {defaultProviders.map((p) => (
                  <CommandGroup key={p.id} heading={p.name}>
                    <CommandItem
                      value={p.name + " default model"}
                      onSelect={() => pick(() => onSelectModel(p.id, ""))}
                    >
                      Default model
                    </CommandItem>
                  </CommandGroup>
                ))}
                {visibleProviders.some(
                  (p) =>
                    (!p.ready || modelCatalog.modelAuthNeeded[p.id]) &&
                    modelCatalog.modelsByProvider[p.id]?.length,
                ) && (
                  <CommandGroup>
                    {visibleProviders
                      .filter((p) => !p.ready || modelCatalog.modelAuthNeeded[p.id])
                      .map((p) => (
                        <CommandItem
                          key={p.id}
                          value={"Configure " + p.name}
                          onSelect={() => {
                            setOpen(false);
                            onOpenSettings?.(p.id);
                          }}
                        >
                          Configure {p.name}…
                        </CommandItem>
                      ))}
                  </CommandGroup>
                )}
              </>
            )}
          </CommandList>
        </Command>
        {supportedEfforts.length > 0 && (
          <div role="group" aria-label="Reasoning effort" className="border-t border-border p-2">
            <span className="text-xs text-muted-foreground">Reasoning effort</span>
            <div className="flex flex-wrap gap-0.5">
              {supportedEfforts.map((option) => (
                <Button
                  key={option.reasoningEffort}
                  aria-pressed={option.reasoningEffort === effort}
                  size="xs"
                  variant={option.reasoningEffort === effort ? "secondary" : "ghost"}
                  onClick={() => onChangeEffort?.(option.reasoningEffort)}
                >
                  {effortLabel(option.reasoningEffort)}
                </Button>
              ))}
            </div>
          </div>
        )}
        {tiers.some((tier) => tier.id !== "default") && (
          <div className="flex min-h-7 items-center justify-between gap-3 border-t border-border px-2 text-xs text-muted-foreground">
            <span>Speed</span>
            <NativeChatSessionSpeedButton
              label="Fast"
              standard={{ id: "default", name: "Standard" }}
              tiers={tiers.filter((tier) => tier.id !== "default")}
              current={serviceTier || "default"}
              disabled={false}
              onSet={onChangeTier}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
