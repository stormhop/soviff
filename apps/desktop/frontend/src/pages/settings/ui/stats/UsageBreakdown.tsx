import { useState } from "react";
import { msg } from "../../../../shared/i18n/use-translate";
import { useRouterStore } from "../../../../shared/router/hash-router";
import { AgentIcon } from "../../../../shared/ui/agent-icon";
import { Button } from "../../../../shared/ui/button";
import { SettingsSegmentedControl } from "../SettingsSegmentedControl";
import type { ProviderLook } from "./use-provider-looks";
import { compact, costLabel, isUnpriced, percent, sortRows, tokensOf, valueOf, type Metric, type Summary } from "./usage-summary";

type View = "models" | "projects" | "chats" | "periods";
const shownRows = 10;

export function UsageBreakdown({ summary, metric, hourly, look }: {
  summary: Summary;
  metric: Metric;
  hourly: boolean;
  look: (id: string) => ProviderLook;
}) {
  const [view, setView] = useState<View>("models");
  const [expanded, setExpanded] = useState(false);
  const labels: Record<View, string> = {
    models: msg("Model"),
    projects: msg("Project"),
    chats: msg("Chat"),
    periods: hourly ? msg("Hour") : msg("Day"),
  };
  const rows = view === "periods" ? summary.periods : sortRows(summary[view], metric);
  const peak = Math.max(0, ...rows.map((row) => valueOf(row.totals, metric)));
  const total = valueOf(summary.totals, metric);
  return (
    <section>
      <header>
        <h2>{msg("Breakdown")}</h2>
        <SettingsSegmentedControl
          size="sm"
          ariaLabel={msg("Usage breakdown")}
          value={view}
          onChange={(next) => {
            setView(next);
            setExpanded(false);
          }}
          options={(["models", "projects", "chats", "periods"] as const).map((value) => ({ value, label: labels[value] }))}
        />
      </header>
      <table className="usage-table">
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">{labels[view]}</th>
            <th scope="col">{msg("Cost")}</th>
            <th scope="col" className="usage-share">{msg("Share")}</th>
            <th scope="col">{msg("Tokens")}</th>
          </tr>
        </thead>
        <tbody>
          {(expanded ? rows : rows.slice(0, shownRows)).map((row, index) => {
            const value = valueOf(row.totals, metric);
            const name = (
              <>
                {row.provider && <AgentIcon agent={row.provider} className="size-3.5 shrink-0" />}
                <span>{row.label}</span>
              </>
            );
            return (
              <tr key={row.key}>
                <td>{index + 1}</td>
                <td>
                  {view === "chats" ? (
                    <button
                      type="button"
                      className="usage-name"
                      aria-label={row.label}
                      onClick={() => useRouterStore.getState().navigate({ screen: "workspaces", threadId: row.key })}
                    >
                      {name}
                    </button>
                  ) : (
                    <div className="usage-name">{name}</div>
                  )}
                  {row.detail && <small>{row.detail}</small>}
                  {value > 0 && (
                    <i
                      className="usage-row-bar"
                      style={{
                        width: `max(6px, ${(value / peak) * 12}rem)`,
                        backgroundColor: row.provider ? look(row.provider).color : "var(--primary)",
                      }}
                    />
                  )}
                </td>
                <td data-unpriced={isUnpriced(row.totals) || undefined}>{costLabel(row.totals)}</td>
                <td className="usage-share">{total && !(metric === "cost" && isUnpriced(row.totals)) ? percent(value / total) : ""}</td>
                <td>{compact(tokensOf(row.totals))}</td>
              </tr>
            );
          })}
          {!rows.length && (
            <tr><td colSpan={5} className="usage-empty">{msg("No usage in this period.")}</td></tr>
          )}
        </tbody>
      </table>
      {rows.length > shownRows && (
        <Button size="sm" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? msg("Show less") : `${msg("Show all")} · ${rows.length}`}
        </Button>
      )}
    </section>
  );
}
