import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  CircleAlert,
  Cloud,
  LoaderCircle,
  RefreshCw,
  Server,
  Settings2,
  Terminal,
} from "lucide-react";
import { api, isKeylessProvider } from "../../../shared/api/client";
import type { Provider } from "../../../entities/provider/model/types";
import { navigateModelOptions, placeModelPopover, type ModelPopoverPlacement } from "../../../entities/provider/lib/popover-position";
import {
  modelCatalogKey,
  readModelCatalog,
  writeModelCatalog,
} from "../../../entities/provider/model/model-cache";
import "./ComposerProviderPicker.css";

type CheckResult = {
  ok: boolean;
  detail: string;
  models: string[];
};

type Props = {
  providers: Provider[];
  providerID: string;
  model: string;
  disabled: boolean;
  onProvider: (id: string) => void;
  onModel: (model: string) => void;
  onSetup: (id?: string) => void;
};

function kindIcon(provider: Provider) {
  if (provider.kind === "codex" || provider.kind === "claude")
    return <Terminal size={15} />;
  if (isKeylessProvider(provider)) return <Server size={15} />;
  return <Cloud size={15} />;
}

export function ComposerProviderPicker({
  providers,
  providerID,
  model,
  disabled,
  onProvider,
  onModel,
  onSetup,
}: Props) {
  const [open, setOpen] = useState<"provider" | "model" | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [modelSearch, setModelSearch] = useState("");
  const [manualModel, setManualModel] = useState("");
  const [modelError, setModelError] = useState("");
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelOpenDown, setModelOpenDown] = useState(false);
  const [modelPlacement, setModelPlacement] = useState<ModelPopoverPlacement | null>(null);
  const [providerPlacement, setProviderPlacement] = useState<ModelPopoverPlacement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const modelPopover = useRef<HTMLDivElement>(null);
  const providerPopover = useRef<HTMLDivElement>(null);
  const providerTrigger = useRef<HTMLButtonElement>(null);
  const modelTrigger = useRef<HTMLButtonElement>(null);
  const discovery = useRef(0);
  const selected = providers.find((provider) => provider.id === providerID);
  const cacheKey = selected ? modelCatalogKey(selected) : "";
  const filteredModels = useMemo(() => {
    const query = modelSearch.trim().toLocaleLowerCase();
    const available = query
      ? models.filter((item) => item.toLocaleLowerCase().includes(query))
      : models;
    return available.slice(0, 500);
  }, [modelSearch, models]);

  useEffect(() => {
    if (!open) return;
    const menu = open === "model" ? modelPopover.current : providerPopover.current;
    const initial = open === "model" ? menu?.querySelector<HTMLInputElement>('input[type="search"]') : menu?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    (initial || menu?.querySelector<HTMLButtonElement>('[role="option"]'))?.focus({ preventScroll: true });
    const handlePointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!root.current?.contains(target) && !modelPopover.current?.contains(target) && !providerPopover.current?.contains(target)) setOpen(null);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(null);
        (open === "provider"
          ? providerTrigger.current
          : modelTrigger.current
        )?.focus();
        return;
      }
      if (menu && menu.contains(event.target as Node)) navigateModelOptions(event, menu);
    };
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const bounds = (open === "model" ? modelTrigger.current : providerTrigger.current)?.getBoundingClientRect();
      if (!bounds) return;
      const placement = placeModelPopover(
        bounds,
        open === "model" ? 384 : 304,
        open === "model" ? 464 : 352,
      );
      if (open === "model") {
        setModelOpenDown(placement.opensDown);
        setModelPlacement(placement);
      } else {
        setProviderPlacement(placement);
      }
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    setModels([]);
    setModelError("");
    setModelSearch("");
    setManualModel("");
    setLoadingModels(false);
    return () => {
      discovery.current++;
    };
  }, [cacheKey]);

  useEffect(() => {
    if (disabled) setOpen(null);
  }, [disabled]);

  async function loadModels() {
    if (!selected || loadingModels) return;
    const request = ++discovery.current;
    setLoadingModels(true);
    setModelError("");
    try {
      const result = await api<CheckResult>("agent/models", {
        agent: { providers: [selected] },
      });
      if (request !== discovery.current) return;
      if (!result.ok) throw new Error(result.detail || "Could not load models");
      setModels(result.models || []);
      writeModelCatalog(cacheKey, result.models || []);
      if (!result.models?.length) setModelError("No models were returned.");
    } catch (error) {
      if (request === discovery.current)
        setModelError(error instanceof Error ? error.message : String(error));
    } finally {
      if (request === discovery.current) setLoadingModels(false);
    }
  }

  useEffect(() => {
    if (open !== "model" || !selected) return;
    const cached = readModelCatalog(cacheKey);
    if (cached) {
      setModels(cached.models);
      return;
    }
    setModels([]);
    void loadModels();
  }, [open, cacheKey]);

  function chooseModel(value: string) {
    onModel(value);
    setModelSearch("");
    setOpen(null);
    modelTrigger.current?.focus();
  }

  return (
    <div
      className="composer-provider"
      ref={root}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget) &&
          !modelPopover.current?.contains(event.relatedTarget as Node) &&
          !providerPopover.current?.contains(event.relatedTarget as Node)
        )
          setOpen(null);
      }}
    >
      <div className="composer-provider-control">
        <button
          type="button"
          ref={providerTrigger}
          className="composer-provider-trigger"
          aria-label="Choose provider"
          aria-haspopup="listbox"
          aria-expanded={open === "provider"}
          disabled={disabled}
          onClick={() => setOpen(open === "provider" ? null : "provider")}
        >
          {selected ? kindIcon(selected) : <Cloud size={15} />}
          <span>{selected?.name || "Choose provider"}</span>
          <ChevronDown size={13} />
        </button>
        {open === "provider" && createPortal((
          <div
            className="composer-provider-popover composer-provider-list"
            role="listbox"
            aria-label="Providers"
            ref={providerPopover}
            style={providerPlacement ? { position: "fixed", left: providerPlacement.left, top: providerPlacement.top, bottom: providerPlacement.bottom, width: providerPlacement.width, maxHeight: providerPlacement.maxHeight } : undefined}
          >
            {providers.map((provider) => (
              <div
                className="composer-provider-option"
                key={provider.id}
                role="group"
                aria-label={provider.name}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={provider.id === providerID}
                  className="composer-provider-choice"
                  onClick={() => {
                    onProvider(provider.id);
                    setOpen(null);
                    providerTrigger.current?.focus();
                  }}
                >
                  {kindIcon(provider)}
                  <span className="composer-provider-choice-copy">
                    <strong>{provider.name}</strong>
                    <small>
                      {provider.ready
                        ? provider.kind === "codex" ||
                          provider.kind === "claude"
                          ? "CLI installed"
                          : "Configured"
                        : "Setup required"}
                    </small>
                  </span>
                  {provider.id === providerID && <Check size={14} />}
                </button>
                {!provider.ready && (
                  <button
                    type="button"
                    className="composer-provider-configure"
                    aria-label={"Configure " + provider.name}
                    onClick={() => {
                      setOpen(null);
                      onSetup(provider.id);
                    }}
                  >
                    <Settings2 size={14} />
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="composer-provider-manage"
              onClick={() => {
                setOpen(null);
                onSetup(selected?.id);
              }}
            >
              <Settings2 size={14} />
              Manage providers
            </button>
          </div>
        ), document.body)}
      </div>
      <div className="composer-model-control">
        <button
          type="button"
          ref={modelTrigger}
          className="composer-model-trigger"
          aria-label="Choose model"
          aria-haspopup="listbox"
          aria-expanded={open === "model"}
          disabled={disabled || !selected}
          onClick={() => setOpen(open === "model" ? null : "model")}
        >
          <span className="composer-model-label">
            {model || selected?.model || (selected?.kind === "codex" || selected?.kind === "claude" ? "CLI default model" : "Choose model")}
          </span>
          <ChevronDown size={13} />
        </button>
        {open === "model" && selected && createPortal((
          <div
            className={`composer-provider-popover composer-model-list${modelOpenDown ? " is-open-down" : " is-open-up"}`}
            role="listbox"
            aria-label="Models"
            ref={modelPopover}
            style={{
              position: "fixed",
              left: modelPlacement?.left ?? 10,
              top: modelPlacement?.top ?? 10,
              bottom: modelPlacement?.bottom ?? "auto",
              width: modelPlacement?.width,
              maxHeight: modelPlacement?.maxHeight,
            }}
          >
            <div className="composer-model-search-row">
              <input
                type="search"
                aria-label="Search models"
                placeholder="Search models"
                value={modelSearch}
                onChange={(event) => setModelSearch(event.target.value)}
              />
              <button
                type="button"
                className="composer-model-refresh"
                aria-label="Refresh models"
                disabled={loadingModels}
                onClick={() => void loadModels()}
              >
                {loadingModels ? <LoaderCircle size={14} className="rotating" /> : <RefreshCw size={14} />}
              </button>
            </div>
            {(selected.model || selected.kind === "codex" || selected.kind === "claude") && <button
              type="button"
              role="option"
              aria-selected={!model || model === selected.model}
              className="composer-model-choice"
              onClick={() => chooseModel("")}
            >
              <span>{selected.model || (selected.kind === "codex" || selected.kind === "claude" ? "CLI default model" : "Choose model")}</span>
              {(!model || model === selected.model) && <Check size={14} />}
            </button>}
            {model && model !== selected.model && !models.includes(model) && (
              <button
                type="button"
                role="option"
                aria-selected
                className="composer-model-choice"
                onClick={() => chooseModel(model)}
              >
                <span>{model}</span>
                <Check size={14} />
              </button>
            )}
            {filteredModels
              .filter((item) => item !== selected.model)
              .map((item) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={
                    model === item || (!model && selected.model === item)
                  }
                  className="composer-model-choice"
                  key={item}
                  onClick={() => chooseModel(item)}
                >
                  <span>{item}</span>
                  {(model === item || (!model && selected.model === item)) && (
                    <Check size={14} />
                  )}
                </button>
              ))}
            {loadingModels && <p className="composer-model-empty" role="status">Loading models…</p>}
            {modelError && (
              <p className="composer-model-error" role="alert">
                <CircleAlert size={13} />
                {modelError}
              </p>
            )}
            {!loadingModels && !modelError && filteredModels.length === 0 && (
              <p className="composer-model-empty">
                {modelSearch ? "No matching models." : "No models available for this connection."}
              </p>
            )}
            <details className="composer-model-custom">
              <summary>Enter model ID manually</summary>
              <form onSubmit={(event) => {
                event.preventDefault();
                if (manualModel.trim()) chooseModel(manualModel.trim());
              }}>
                <input
                  aria-label="Custom model ID"
                  placeholder="Provider-specific model ID"
                  value={manualModel}
                  onChange={(event) => setManualModel(event.target.value)}
                />
                <button type="submit" disabled={!manualModel.trim()}>Use</button>
              </form>
            </details>
          </div>
        ), document.body)}
      </div>
    </div>
  );
}
