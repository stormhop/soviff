import { useEffect, useState } from "react";
import {
  approvalModeInfo,
  type ApprovalMode,
} from "../entities/harness/model/types";
import { msg } from "../shared/i18n/use-translate";
import { read } from "./model";
import { OptionList, Picker } from "./ui";

export type Catalog = {
  loading?: boolean;
  failed?: boolean;
  model?: string;
  effort?: string;
  modes: string[];
  models: { id: string; name: string; efforts?: string[]; effort?: string }[];
};
export type Choice = { model: string; effort: string; mode: string };

const catalogs = new Map<string, Catalog>();

export function useCatalog(agent: string | undefined, enabled = true) {
  const [, refresh] = useState(0);
  const [failed, setFailed] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!agent || !enabled) return;
    const known = catalogs.get(agent);
    if (known && !known.failed) return;
    const abort = new AbortController();
    let timer: number;
    let errors = 0;
    setFailed("");
    async function load() {
      try {
        const next = await read<Catalog>(
          "models",
          { agent: agent! },
          abort.signal,
        );
        if (abort.signal.aborted) return;
        errors = 0;
        if (!next.loading) {
          catalogs.set(agent!, next);
          if (next.failed) setFailed(agent!);
          refresh((n) => n + 1);
          return;
        }
      } catch {
        if (abort.signal.aborted) return;
        if (++errors > 4) {
          setFailed(agent!);
          return;
        }
      }
      timer = window.setTimeout(load, 1200);
    }
    void load();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [agent, enabled, attempt]);
  return {
    catalog: agent ? catalogs.get(agent) : undefined,
    failed: !!agent && failed === agent,
    retry: () => retry((n) => n + 1),
  };
}

export function effortName(value: string) {
  const names: Record<string, string> = {
    minimal: msg("Minimal"),
    low: msg("Low"),
    medium: msg("Medium"),
    high: msg("High"),
    xhigh: msg("Extra high"),
    max: msg("Max"),
    none: msg("Off"),
    off: msg("Off"),
  };
  return names[value] || value;
}

const knownModes = ["ask", "accept-edits", "auto", "full-access", "own"];

function modeInfo(mode: string, agent?: { name: string }) {
  if (!knownModes.includes(mode)) return { name: mode, desc: "" };
  return approvalModeInfo(
    mode as ApprovalMode,
    agent ? { kind: "", name: agent.name } : undefined,
  );
}

export function modelName(catalog: Catalog | undefined, id: string) {
  return (
    catalog?.models.find((m) => m.id === id)?.name || id || msg("Default model")
  );
}

export function choiceName(
  catalog: Catalog | undefined,
  value: Choice,
  agent?: { name: string },
) {
  return [
    modelName(catalog, value.model),
    value.effort && effortName(value.effort),
    value.mode !== "ask" && modeInfo(value.mode, agent).name,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function ModelFields({
  value,
  change,
  state,
  agent,
}: {
  value: Choice;
  change: (next: Choice) => void;
  state: ReturnType<typeof useCatalog>;
  agent?: { name: string };
}) {
  const { catalog, failed, retry } = state;
  const problem = failed && (
    <p className="field-note" role="alert">
      {msg("Could not load the models.")}{" "}
      <button type="button" className="text-button" onClick={retry}>
        {msg("Retry")}
      </button>
    </p>
  );
  if (!catalog)
    return problem || <p className="field-note">{msg("Loading models…")}</p>;
  const model = catalog.models.find((m) => m.id === value.model);
  const efforts = model?.efforts ?? [];
  const modes = catalog.modes.includes(value.mode)
    ? catalog.modes
    : [value.mode, ...catalog.modes];
  return (
    <>
      {problem}
      <Picker
        name="mode"
        label={msg("Action approvals")}
        value={value.mode}
        options={modes.map((mode) => {
          const info = modeInfo(mode, agent);
          return { id: mode, name: info.name, detail: info.desc };
        })}
        disabled={modes.length < 2}
        change={(mode) => change({ ...value, mode })}
      />
      {catalog.modes.length < 2 && (
        <p className="field-note">
          {msg("Other modes require full access, granted on the computer.")}
        </p>
      )}
      {efforts.length > 0 && (
        <>
          <h3>{msg("Reasoning effort")}</h3>
          <div
            className="chips"
            role="radiogroup"
            aria-label={msg("Reasoning effort")}
          >
            {efforts.map((effort) => (
              <button
                key={effort}
                type="button"
                role="radio"
                data-effort={effort}
                aria-checked={effort === value.effort}
                onClick={() => change({ ...value, effort })}
              >
                {effortName(effort)}
              </button>
            ))}
          </div>
        </>
      )}
      <h3>{msg("Model")}</h3>
      <OptionList
        label={msg("Model")}
        value={value.model}
        options={catalog.models}
        change={(id) => {
          const next = catalog.models.find((m) => m.id === id);
          change({
            ...value,
            model: id,
            effort: next?.efforts?.includes(value.effort)
              ? value.effort
              : next?.effort || "",
          });
        }}
      />
    </>
  );
}
