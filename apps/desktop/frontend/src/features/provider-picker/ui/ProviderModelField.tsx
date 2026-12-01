import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, LoaderCircle, RefreshCw } from "lucide-react";
import { useProviderModelsQuery } from "../../../shared/api/query-client";
import { isCLIProvider, type Provider } from "../../../entities/provider/model/types";
import {
  navigateModelOptions,
  placeModelPopover,
  type ModelPopoverPlacement,
} from "../../../entities/provider/lib/popover-position";

export function ProviderModelField({
  provider,
  onModel,
}: {
  provider: Provider;
  onModel: (model: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [manualModel, setManualModel] = useState("");
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [placement, setPlacement] = useState<ModelPopoverPlacement>({
    left: 10,
    top: 10,
    bottom: "auto",
    width: 320,
    maxHeight: 320,
    opensDown: true,
  });

  const modelsQuery = useProviderModelsQuery(provider, enabled);
  const models = modelsQuery.data?.models || [];
  const loading = modelsQuery.isFetching;
  const error =
    modelsQuery.isError && modelsQuery.error
      ? modelsQuery.error instanceof Error
        ? modelsQuery.error.message
        : String(modelsQuery.error)
      : enabled && !loading && modelsQuery.isSuccess && models.length === 0
        ? "The connection did not return model IDs."
        : "";

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return models
      .filter((model) => !query || model.toLocaleLowerCase().includes(query));
  }, [models, search]);

  useLayoutEffect(() => {
    setSearch("");
    setManualModel("");
    setOpen(false);
    setEnabled(false);
  }, [provider.id, provider.kind, provider.binary, provider.baseURL, provider.keyEnv]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const bounds = trigger.current?.getBoundingClientRect();
      if (!bounds) return;
      setPlacement(placeModelPopover(bounds, 384, 384));
    };
    place();
    popover.current?.querySelector("input")?.focus({ preventScroll: true });
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!root.current?.contains(target) && !popover.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  function choose(model: string) {
    onModel(model);
    setOpen(false);
    trigger.current?.focus();
  }

  function discover(force = false) {
    setEnabled(true);
    if (force) {
      void modelsQuery.refetch();
    }
  }

  return (
    <div className="provider-model-field" ref={root}>
      <div className="provider-model-label">Model</div>
      <div className="provider-model-picker">
        <button
          type="button"
          ref={trigger}
          className="btn provider-model-trigger"
          aria-label="Choose provider model"
          aria-expanded={open}
          onClick={() => {
            const nextOpen = !open;
            setOpen(nextOpen);
            if (nextOpen) discover();
          }}
        >
          <span>
            {provider.model ||
              (isCLIProvider(provider)
                ? "CLI default model"
                : "Choose model")}
          </span>
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          className="btn ghost"
          aria-label="Refresh model list"
          disabled={loading}
          onClick={() => {
            setOpen(true);
            discover(true);
          }}
        >
          {loading ? <LoaderCircle size={14} className="rotating" /> : <RefreshCw size={14} />}
          <span>{loading ? "Loading…" : models.length ? "Refresh" : "Find models"}</span>
        </button>
      </div>
      <small>
        {isCLIProvider(provider)
          ? "Choose a model or keep the CLI default."
          : "Select a model reported by this endpoint."}
      </small>
      {open &&
        createPortal(
          <div
            className={[`provider-model-popover${placement.opensDown ? " is-open-down" : " is-open-up"}`, "floating-tooltip"].filter(Boolean).join(" ")}
            role="listbox"
            aria-label="Available models"
            ref={popover}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setOpen(false);
                trigger.current?.focus();
              } else {
                navigateModelOptions(event.nativeEvent, event.currentTarget);
              }
            }} style={{ left: placement.left, top: placement.top, bottom: placement.bottom, width: placement.width, maxHeight: `${placement.maxHeight}px` }}
          >
            <input
              type="search"
              aria-label="Search available models"
              placeholder="Search models"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {(isCLIProvider(provider)) && (
              <button
                type="button"
                role="option"
                aria-selected={!provider.model}
                onClick={() => choose("")}
              >
                <span>CLI default model</span>
                {!provider.model && <Check size={14} />}
              </button>
            )}
            {provider.model && !models.includes(provider.model) && (
              <button
                type="button"
                role="option"
                aria-selected
                onClick={() => choose(provider.model)}
              >
                <span>{provider.model} · Current</span>
                <Check size={14} />
              </button>
            )}
            {filtered.map((model) => (
              <button
                type="button"
                role="option"
                aria-selected={provider.model === model}
                key={model}
                onClick={() => choose(model)}
              >
                <span>{model}</span>
                {provider.model === model && <Check size={14} />}
              </button>
            ))}
            {loading && <p role="status">Loading models…</p>}
            {error && (
              <p className="provider-model-error" role="alert">
                {error}
              </p>
            )}
            {!loading && !error && !filtered.length && (
              <p>{search ? "No matching models." : "No models were found."}</p>
            )}
          </div>,
          document.body,
        )}
      {!open && error && (
        <p className="provider-model-error" role="alert">
          {error}
        </p>
      )}
      <details className="provider-model-advanced">
        <summary>Enter model ID manually</summary>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (manualModel.trim()) {
              onModel(manualModel.trim());
              setManualModel("");
            }
          }}
        >
          <input
            className="text-input mono" aria-label="Manual provider model ID"
            value={manualModel}
            onChange={(event) => setManualModel(event.target.value)}
            placeholder="Provider-specific model ID"
          />
          <button className="btn" type="submit" disabled={!manualModel.trim()}>
            Use
          </button>
        </form>
      </details>
    </div>
  );
}
