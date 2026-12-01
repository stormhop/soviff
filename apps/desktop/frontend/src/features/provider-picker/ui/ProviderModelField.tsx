import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, LoaderCircle, RefreshCw } from "lucide-react";
import { api } from "../../../shared/api/client";
import type { Provider } from "../../../entities/provider/model/types";
import { modelCatalogKey, readModelCatalog, writeModelCatalog } from "../../../entities/provider/model/model-cache";
import { navigateModelOptions, placeModelPopover, type ModelPopoverPlacement } from "../../../entities/provider/lib/popover-position";

type ModelsResult = {
  ok: boolean;
  detail: string;
  models: string[];
};

export function ProviderModelField({
  provider,
  secret,
  onModel,
}: {
  provider: Provider;
  secret: string;
  onModel: (model: string) => void;
}) {
  const key = modelCatalogKey(provider);
  const requestKey = secret ? JSON.stringify([key, secret]) : key;
  const [models, setModels] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [manualModel, setManualModel] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const request = useRef(0);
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
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return models.filter((model) => !query || model.toLocaleLowerCase().includes(query)).slice(0, 500);
  }, [models, search]);

  useLayoutEffect(() => {
    const cached = secret ? undefined : readModelCatalog(key);
    setModels(cached?.models || []);
    setSearch("");
    setManualModel("");
    setError("");
    setOpen(false);
    setLoading(false);
    request.current++;
  }, [requestKey]);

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

  async function discover(force = false) {
    if (loading) return;
    const cached = secret ? undefined : readModelCatalog(key);
    if (!force && cached) {
      setModels(cached.models);
      setOpen(true);
      return;
    }
    const id = ++request.current;
    setLoading(true);
    setError("");
    try {
      const result = await api<ModelsResult>("agent/models", {
        agent: {
          providers: [provider],
          keys: secret ? { [provider.id]: secret } : {},
        },
      });
      if (request.current !== id) return;
      if (!result.ok) throw new Error(result.detail || "Could not load models");
      const next = [...new Set((result.models || []).filter(Boolean))];
      if (!secret) writeModelCatalog(key, next);
      setModels(next);
      if (!next.length) setError("The connection did not return model IDs.");
    } catch (e) {
      if (request.current === id)
        setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (request.current === id) setLoading(false);
    }
  }

  return (
    <div className="provider-model-field" ref={root}>
      <div className="provider-model-label">Model</div>
      <div className="provider-model-picker">
          <button
            type="button"
            ref={trigger}
            className="provider-model-trigger"
            aria-label="Choose provider model"
            aria-expanded={open}
            onClick={() => {
              const nextOpen = !open;
              setOpen(nextOpen);
              if (nextOpen) void discover();
            }}
          >
            <span>{provider.model || (provider.kind === "codex" || provider.kind === "claude" ? "CLI default model" : "Choose model")}</span>
            <ChevronDown size={14} />
          </button>
          <button
            type="button"
            className="provider-model-refresh"
            aria-label="Refresh model list"
            disabled={loading}
            onClick={() => { setOpen(true); void discover(true); }}
          >
            {loading ? <LoaderCircle size={14} className="rotating" /> : <RefreshCw size={14} />}
            <span>{loading ? "Loading…" : models.length ? "Refresh" : "Find models"}</span>
          </button>
      </div>
      <small>{provider.kind === "codex" || provider.kind === "claude" ? "Choose a model or keep the CLI default." : "Select a model reported by this endpoint."}</small>
      {open && createPortal((
        <div
          className={`provider-model-popover${placement.opensDown ? " is-open-down" : " is-open-up"}`}
          role="listbox"
          aria-label="Available models"
          ref={popover}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setOpen(false);
              trigger.current?.focus();
            } else {
              navigateModelOptions(event.nativeEvent, event.currentTarget);
            }
          }}
          style={{ position: "fixed", left: placement.left, top: placement.top, bottom: placement.bottom, width: placement.width, maxHeight: `${placement.maxHeight}px` }}
        >
          <input
            type="search"
            aria-label="Search available models"
            placeholder="Search models"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {(provider.kind === "codex" || provider.kind === "claude") && <button
            type="button"
            role="option"
            aria-selected={!provider.model}
            onClick={() => {
              onModel("");
              setOpen(false);
            }}
          >
            <span>CLI default model</span>
            {!provider.model && <Check size={14} />}
          </button>}
          {provider.model && !models.includes(provider.model) && (
            <button
              type="button"
              role="option"
              aria-selected
              onClick={() => {
                onModel(provider.model);
                setOpen(false);
              }}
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
              onClick={() => {
                onModel(model);
                setOpen(false);
              }}
            >
              <span>{model}</span>
              {provider.model === model && <Check size={14} />}
            </button>
          ))}
          {loading && <p role="status">Loading models…</p>}
          {error && <p className="provider-model-error" role="alert">{error}</p>}
          {!loading && !error && !filtered.length && <p>{search ? "No matching models." : "No models were found."}</p>}
        </div>
      ), document.body)}
      {!open && error && <p className="provider-model-error" role="alert">{error}</p>}
      <details className="provider-model-advanced">
        <summary>Enter model ID manually</summary>
        <form onSubmit={(event) => {
          event.preventDefault();
          if (manualModel.trim()) {
            onModel(manualModel.trim());
            setManualModel("");
          }
        }}>
          <input
            aria-label="Manual provider model ID"
            value={manualModel}
            onChange={(event) => setManualModel(event.target.value)}
            placeholder="Provider-specific model ID"
          />
          <button className="button" type="submit" disabled={!manualModel.trim()}>Use</button>
        </form>
      </details>
    </div>
  );
}
