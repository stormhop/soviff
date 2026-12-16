import { msg } from "../../../shared/i18n/use-translate";
import { useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, RefreshCw, SlidersHorizontal, X } from "lucide-react";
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
import { shortEffortLabel } from "../../../entities/harness/model/types";
import { agentKind, providerDisplayName } from "../../../entities/provider/model/types";
import { AgentIcon } from "../../../shared/ui/agent-icon";
import { Hint } from "../../../shared/ui/Hint";
import { ModelSettings } from "./ModelSettings";
import { useNativeChatPickerFocusReturn } from "./native-chat-picker-focus-return";
import { modelSearchMatches, modelSearchTerms, usePickerModels } from "./model/model-picker";
import type { NativeChatComposerProps } from "./model/types";

export function SessionOptions({
  provider,
  model,
  modelCatalog,
  needsModel,
  loadingModels,
  onRefreshModels,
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
  | "needsModel"
  | "loadingModels"
  | "onRefreshModels"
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
  const [highlighted, setHighlighted] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const [searchHeight, setSearchHeight] = useState<number>();
  const inputRef = useRef<HTMLInputElement>(null);
  const focus = useNativeChatPickerFocusReturn(focusComposer);
  const { models, pending, saved, older, hidden } = usePickerModels(
    provider, modelCatalog, model, open, loadingModels, onRefreshModels,
  );
  const terms = modelSearchTerms(search);
  const codex = provider?.kind === "codex";
  const needsSetup = provider && (!provider.ready || modelCatalog?.signInRequired);
  const showSelection = !codex || !(needsModel || saved || needsSetup);
  const currentLabel = (showSelection && (modelCatalog?.modelOptions?.[model]?.displayName || model)) ||
    (pending ? msg("Loading…") : msg("Select model"));
  let catalogNotice = "";
  if (codex && !pending) {
    if (saved) catalogNotice = msg("Saved models");
    else if (modelCatalog?.signInRequired) catalogNotice = msg("Sign in to Codex to load models.");
    else if (provider.ready && !models.length) catalogNotice = msg("No models are available for this provider.");
    else if (needsModel && model) catalogNotice = msg("{{model}} is unavailable. Select another model.", { model });
  }
  const showOlder = !terms.length && older.size > 0;
  const olderExpanded = expanded ?? older.has(model);
  const visibleModels = terms.length
    ? models.filter((id) => {
      const option = modelCatalog?.modelOptions?.[id];
      return modelSearchMatches(terms, [id, option?.displayName ?? "", option?.description ?? ""]);
    })
    : models.filter((id) => (!hidden.has(id) || id === model) && !older.has(id));
  const olderModels = showOlder && olderExpanded ? models.filter((id) => older.has(id)) : [];
  const activeSpeed = tiers.find((tier) => tier.id === serviceTier && tier.id !== "default");
  const optionLabel = [
    supportedEfforts.length && effort ? shortEffortLabel(effort) : "",
    activeSpeed && msg(activeSpeed.name),
  ].filter(Boolean).join(" · ");

  function filterModels(value: string) {
    if (!search && value) setSearchHeight(pending ? undefined : listRef.current?.offsetHeight);
    setSearch(value);
    if (listRef.current) listRef.current.scrollTop = 0;
  }

  function changeOpen(next: boolean) {
    onOpenChange(next);
    if (!next) {
      setSearch("");
      setHighlighted("");
      setExpanded(null);
    }
  }

  function renderModel(id: string) {
    const option = modelCatalog?.modelOptions?.[id];
    const current = showSelection && id === model;
    const name = option?.displayName || id;
    return (
      <CommandItem
        key={id}
        value={id}
        className="session-model-row"
        data-older-model={older.has(id) || undefined}
        aria-label={name}
        disabled={saved}
        aria-current={current || undefined}
        aria-description={option?.description}
        onSelect={() => {
          focus.notePick();
          if (current) changeOpen(false);
          else onSelectModel(id);
        }}
      >
        <Hint label={option?.description || name}>
          <span className="min-w-0 flex-1 truncate">{name}</span>
        </Hint>
        {!saved && id === modelCatalog?.defaultModel && (
          <span className="shrink-0 text-2xs text-muted-foreground">{msg("Default")}</span>
        )}
        {current && <Check className="size-3.5 text-primary" strokeWidth={2} />}
      </CommandItem>
    );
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
          className="native-chat-composer-chip max-w-72"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && !open) {
              event.preventDefault();
              changeOpen(true);
            }
          }}
        >
          <span data-composer-label className="flex min-w-0 items-center gap-1">
            <span className="truncate text-chat-foreground">{currentLabel}</span>
            {showSelection && optionLabel && <span>{optionLabel}</span>}
            <ChevronDown className="size-3" />
          </span>
          <SlidersHorizontal data-composer-compact-icon className="hidden size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        collisionPadding={8}
        sideOffset={4}
        className="session-model-picker flex flex-col rounded-lg p-0"
        aria-label={msg("Model")}
        onInteractOutside={focus.onInteractOutside}
        onCloseAutoFocus={focus.onCloseAutoFocus}
      >
        <Command
          surface="inline"
          className="h-auto min-h-0 rounded-none"
          label={msg("Search models")}
          shouldFilter={false}
          value={pending || saved ? "" : highlighted || (showSelection ? model : "")}
          onValueChange={setHighlighted}
        >
          <CommandInput
            ref={inputRef}
            placeholder={msg("Search models…")}
            value={search}
            onValueChange={filterModels}
            className="h-8 min-w-0 flex-1 py-0 text-xs"
            iconClassName="mr-1.5 size-3.5"
            wrapperClassName="shrink-0 bg-transparent px-2.5 py-0"
            trailing={
              <>
                {search && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={msg("Clear search")}
                    onClick={() => {
                      filterModels("");
                      inputRef.current?.focus();
                    }}
                  >
                    <X />
                  </Button>
                )}
                {codex && provider.ready && (
                  <Hint label={msg("Refresh models")}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={msg("Refresh models")}
                      disabled={loadingModels}
                      onClick={() => {
                        onRefreshModels();
                        inputRef.current?.focus();
                      }}
                    >
                      <RefreshCw className={loadingModels ? "size-3 motion-safe:animate-spin" : "size-3"} />
                    </Button>
                  </Hint>
                )}
                {provider && (
                  <span className="session-model-provider">
                    <span aria-hidden="true"><AgentIcon agent={agentKind(provider)} /></span>
                    <span className="truncate">{providerDisplayName(provider.name)}</span>
                  </span>
                )}
              </>
            }
          />
          {catalogNotice && (
            <p role="status" className="shrink-0 wrap-anywhere px-3 pt-2 text-xs text-muted-foreground">
              {catalogNotice}
            </p>
          )}
          <CommandList
            ref={listRef}
            aria-busy={loadingModels}
            className="session-model-list scroll-py-1"
            style={{ height: search ? searchHeight : undefined }}
            onMouseDown={(event) => {
              event.preventDefault();
              inputRef.current?.focus();
            }}
          >
            {!pending && terms.length > 0 && !visibleModels.length && <CommandEmpty className="py-3 text-xs">{msg("No models match your search.")}</CommandEmpty>}
            <CommandGroup className="p-1">
              {visibleModels.map(renderModel)}
              {showOlder && (
                <CommandItem
                  value="__older_models__"
                  className="session-model-row text-xs text-muted-foreground"
                  aria-expanded={olderExpanded}
                  onSelect={() => {
                    setExpanded(!olderExpanded);
                    if (!olderExpanded) requestAnimationFrame(() => {
                      listRef.current?.querySelector("[data-older-model]")?.scrollIntoView({ block: "nearest" });
                    });
                  }}
                >
                  <ChevronRight className={`size-3.5 transition-transform ${olderExpanded ? "rotate-90" : ""}`} />
                  {msg("More models ({{count}})", { count: older.size })}
                </CommandItem>
              )}
              {olderModels.map(renderModel)}
              {pending && (
                <CommandItem disabled>{msg("Loading models…")}</CommandItem>
              )}
              {!codex && !terms.length && provider && !needsSetup && !models.length && !loadingModels && (
                <CommandItem value="Default model" onSelect={() => onSelectModel("")}>{msg("Default model")}</CommandItem>
              )}
              {!pending && !terms.length && needsSetup && !catalogNotice && !modelCatalog?.models?.length && (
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
        {!pending && showSelection && (
          <ModelSettings
            efforts={supportedEfforts}
            effort={effort}
            onEffort={(value) => {
              focus.notePick();
              onChangeEffort?.(value);
              changeOpen(false);
            }}
            tiers={tiers}
            tier={serviceTier}
            onTier={onChangeTier}
            disabled={disabled}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
