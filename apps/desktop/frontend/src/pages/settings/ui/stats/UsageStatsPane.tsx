import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/components/ui/dropdown-menu";
import { StatCard } from "./StatCard";
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, SlidersHorizontal, Coins, Download, Hash, MessagesSquare, Repeat2 } from "lucide-react";
import {
  readStats,
  saveUsageCard,
  type Stats,
  type UsageWindow,
} from "../../../../shared/api/usage-stats";
import { useRouterStore } from "../../../../shared/router/hash-router";
import { DailyChart } from "./DailyChart";
import {
  compact,
  estimate,
  providerName,
  sources,
  summarize,
} from "./usage-summary";
import "./usage-stats.css";

function Breakdown({
  title,
  values,
}: {
  title: string;
  values: Map<string, number>;
}) {
  const [offset, setOffset] = useState(0);
  const entries = [...values].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  return (
    <section>
      <h2 id={title.toLowerCase().replace(" ", "-")}>{title}</h2>
      <div className="usage-ranking">
        {entries.slice(offset, offset + 12).map(([key, n]) => (
          <div key={key}>
            <span>{key}</span>
            <strong>{compact(n)}</strong>
            <i style={{ width: (n / (entries[0][1] || 1)) * 100 + "%" }} />
          </div>
        ))}
        {!entries.length && <small>No usage in this period.</small>}
      </div>
      {entries.length > 12 && (
        <div className="usage-history-nav">
          <button
            className="btn"
            disabled={offset === 0}
            onClick={() => setOffset(offset - 12)}
          >
            Previous
          </button>
          <span>
            {offset + 1}–{Math.min(offset + 12, entries.length)} of{" "}
            {entries.length}
          </span>
          <button
            className="btn"
            disabled={offset + 12 >= entries.length}
            onClick={() => setOffset(offset + 12)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}
const windowName = (w: UsageWindow) =>
  w.label || (w.windowDurationMins === 10080
    ? "Weekly"
    : w.windowDurationMins === 300
      ? "5-hour"
      : w.windowDurationMins + " min");
const timestamp = (value: number) =>
  new Date(value * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
function Limits({ data }: { data: Stats }) {
  const [page, setPage] = useState(0);
  const history = data.history || [];
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(history.length / 12) - 1),
  );
  return (
    <section className="usage-limits">
      <header>
        <h2>Account limits</h2>
        <small>{data.account}</small>
      </header>
      {data.windows?.length ? (
        data.windows.map((w, index) => (
          <div className="usage-window" key={index}>
            <span>{windowName(w)}</span>
            <span
              className="hk-usage-track"
              role="meter"
              aria-label={windowName(w) + " quota used"}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={w.usedPercent}
            >
              <span
                data-warning={w.usedPercent >= 80}
                style={{ width: w.usedPercent + "%" }}
              />
            </span>
            <strong>{Math.round(w.usedPercent)}% used</strong>
            <small>
              {w.resetsAt > 0
                ? "Resets " + timestamp(w.resetsAt)
                : "Reset unavailable"}
            </small>
          </div>
        ))
      ) : (
        <small>No current quota reading.</small>
      )}
      <details>
        <summary>Window history ({data.history?.length || 0})</summary>
        <div className="usage-history">
          {history.slice(current * 12, (current + 1) * 12).map((w) => (
            <div key={w.windowDurationMins + "-" + w.resetsAt}>
              {windowName(w)} · {Math.round(w.usedPercent)}% used · Reset{" "}
              {timestamp(w.resetsAt)}
            </div>
          ))}
          {!data.history?.length && (
            <small>No windows recorded in this period.</small>
          )}
        </div>
        {history.length > 12 && (
          <div className="usage-history-nav">
            <button
              className="btn"
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              Newer
            </button>
            <span>
              {current + 1} / {Math.ceil(history.length / 12)}
            </span>
            <button
              className="btn"
              disabled={(current + 1) * 12 >= history.length}
              onClick={() => setPage(current + 1)}
            >
              Older
            </button>
          </div>
        )}
      </details>
    </section>
  );
}
function StatsContent({
  data,
  days,
  provider,
}: {
  data: Stats;
  days: number;
  provider: string;
}) {
  const summary = useMemo(() => summarize(data, days), [data, days]);
  const { totals } = summary;
  const card = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  const period =
    (provider ? providerName(provider) : "Overview") +
    " · Last " +
    days +
    " days";
  async function save() {
    if (!card.current || saving) return;
    setSaving(true);
    setError("");
    try {
      const { toPng } = await import("html-to-image");
      const content = await toPng(card.current, {
        pixelRatio: 2,
        skipFonts: true,
        backgroundColor: getComputedStyle(card.current).backgroundColor,
      });
      if ((await saveUsageCard(content)) === "download") {
        const link = document.createElement("a");
        link.download = "hunklo-usage.png";
        link.href = content;
        link.click();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <div className="usage-share">
        <button
          id="share-usage"
          className="btn"
          disabled={saving}
          onClick={save}
        >
          <Download size={14} />
          {saving ? "Saving…" : "Share usage"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="usage-export" aria-hidden="true">
        <div ref={card} className="usage-export-card">
          <h2>Hunklo · Stats &amp; Usage</h2>
          <p>{period}</p>
          <strong>{compact(totals.tokens)} tokens</strong>
          <p>
            {data.chats} chats · {totals.turns} turns
          </p>
          <p>Est. cost {estimate(totals)}</p>
          <small>{sources(totals)}</small>
        </div>
      </div>
      <section className="@container">
        <h2>{provider ? providerName(provider) + " usage" : "Usage Overview"}</h2>
        <div className="usage-metrics mt-4 grid gap-3 @md:grid-cols-2 @4xl:grid-cols-4">
          <StatCard label="Tokens" value={compact(totals.tokens)} icon={<Hash className="size-4" />} />
          <StatCard label="Est. cost" value={estimate(totals)} icon={<Coins className="size-4" />} />
          <StatCard label="Chats" value={data.chats.toLocaleString()} icon={<MessagesSquare className="size-4" />} />
          <StatCard label="Turns" value={totals.turns.toLocaleString()} icon={<Repeat2 className="size-4" />} />
        </div>
        <small className="usage-sources">
          {sources(totals) || "No completed turns in this period."}
        </small>
      </section>
      {provider && <Limits data={data} />}
      <DailyChart {...summary} />
      <div className="usage-breakdowns">
        <Breakdown title="By model" values={summary.models} />
        <Breakdown title="By project" values={summary.projects} />
      </div>
      <section>
        <h2 id="recent-sessions">Recent sessions</h2>
        <div className="usage-table">
          <table>
            <thead>
              <tr>
                {["Chat", "Workspace", "Model", "Tokens", "Est. cost"].map(
                  (x) => (
                    <th key={x}>{x}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {data.sessions.map((s) => (
                <tr key={s.id}>
                  <td>
                    <button
                      onClick={() =>
                        useRouterStore
                          .getState()
                          .navigate({ screen: "workspaces", threadId: s.id })
                      }
                    >
                      {s.title || "Untitled chat"}
                    </button>
                  </td>
                  <td>{s.workspace || "Unknown"}</td>
                  <td>{s.model || "Unknown"}</td>
                  <td>{compact(s.tokens)}</td>
                  <td>
                    {estimate(s)}
                    <small>{sources(s)}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.sessions.length && <p>No recent sessions in this period.</p>}
        </div>
      </section>
    </>
  );
}
export function UsageStatsPane() {
  const [provider, setProvider] = useState(""),
    [days, setDays] = useState(30);
  const query = useQuery({
    queryKey: ["usage-stats", days, provider],
    queryFn: ({ signal }) => readStats(days, provider, signal),
  });
  return (
    <div className="usage-stats">
      <div className="usage-filters">
        <h3 className="mr-auto text-sm font-semibold">Usage tracking</h3>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" aria-label="Usage provider" className="min-w-36 justify-between">
              {provider ? providerName(provider) : "Overview"}
              <ChevronDown className="ml-1 size-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuRadioGroup value={provider} onValueChange={setProvider}>
              {["", "codex", "claude", "antigravity"].map((key) => (
                <DropdownMenuRadioItem key={key} value={key} indicator="check">
                  {key ? providerName(key) : "Overview"}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="Usage period">
              <SlidersHorizontal className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuRadioGroup value={String(days)} onValueChange={(value) => setDays(Number(value))}>
              {[7, 30, 90].map((n) => (
                <DropdownMenuRadioItem key={n} value={String(n)} indicator="check">Last {n} days</DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {query.isError && <p role="alert">{query.error.message}</p>}
      {query.isPending && <p role="status">Loading usage…</p>}
      {query.data && (
        <StatsContent
          key={provider + days}
          data={query.data}
          days={days}
          provider={provider}
        />
      )}
    </div>
  );
}
