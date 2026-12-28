import { useMemo, useRef, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Download, Info, LoaderCircle } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { readStats, saveUsageCard, type Stats } from "../../../../shared/api/usage-stats";
import { currentLanguage } from "../../../../shared/i18n/language";
import { msg } from "../../../../shared/i18n/use-translate";
import { useSettled } from "../../../../shared/lib/use-settled";
import { AgentIcon } from "../../../../shared/ui/agent-icon";
import { Button } from "../../../../shared/ui/button";
import { Hint } from "../../../../shared/ui/Hint";
import { Bone, Skeleton } from "../../../../shared/ui/skeleton";
import { SettingsSegmentedControl } from "../SettingsSegmentedControl";
import { UsageBreakdown } from "./UsageBreakdown";
import { UsageChart } from "./UsageChart";
import { UsageLimits } from "./UsageLimits";
import { useProviderLooks } from "./use-provider-looks";
import { compact, money, percent, providerName, summarize, tokensOf, valueOf, type Metric } from "./usage-summary";
import "./usage-stats.css";

const chatCount = (count: number) =>
  msg("{{count}} chats", { count, defaultValue_one: "{{count}} chat" });

const tokenCount = (value: number) => msg("{{value}} tokens", { value: compact(value) });

const ink = (share: number) => `color-mix(in oklab, var(--foreground) ${share}%, var(--background))`;

function StatsContent({ data, days, provider, metric, card, error }: {
  data: Stats;
  days: number;
  provider: string;
  metric: Metric;
  card: RefObject<HTMLDivElement | null>;
  error: string;
}) {
  const summary = useMemo(() => summarize(data), [data]);
  const { totals } = summary;
  const look = useProviderLooks(summary.providers.map(({ id }) => id));
  const providers = [...summary.providers].sort((a, b) => valueOf(b.totals, metric) - valueOf(a.totals, metric));
  const total = valueOf(totals, metric);
  const format = metric === "cost" ? money : compact;
  const hourly = days === 1;
  const scope = provider ? providerName(provider) : msg("All providers");
  const parts = metric === "cost"
    ? [
        { label: msg("Input"), value: totals.inputCost, color: ink(60) },
        { label: msg("Cache read"), value: totals.cachedCost, color: ink(30) },
        { label: msg("Output"), value: totals.outputCost, color: ink(100) },
        { label: msg("Other"), value: totals.cost - totals.inputCost - totals.cachedCost - totals.outputCost, color: ink(44) },
      ].filter(({ value }) => value >= 0.005)
    : [
        { label: msg("Input"), value: totals.input, color: ink(60) },
        { label: msg("Cache read"), value: totals.cached, color: ink(30) },
        { label: msg("Output"), value: totals.output, color: ink(100) },
      ].filter(({ value }) => value > 0);
  const heading = metric === "cost"
    ? hourly ? msg("Hourly cost") : msg("Daily cost")
    : hourly ? msg("Hourly tokens") : msg("Daily tokens");
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <div className="usage-export" aria-hidden="true">
        <div ref={card} className="usage-export-card">
          <h2>{msg("Soviff · Stats & Usage")}</h2>
          <p>{hourly ? msg("{{scope}} · Last 24 hours", { scope }) : msg("{{scope}} · Last {{count}} days", { scope, count: days })}</p>
          <strong>{money(totals.cost)}</strong>
          <p>{msg("API estimate")}</p>
          <p>{tokenCount(tokensOf(totals))} · {chatCount(data.chats)}</p>
        </div>
      </div>
      <section className="usage-overview">
        <div className="usage-summary">
          <div>
            <p className="usage-total">{format(total)}</p>
            <p className="usage-note">
              <span>{chatCount(data.chats)}</span>
              {metric === "cost" && <span>· {msg("API estimate")}</span>}
              {metric === "cost" && (
                <Hint
                  label={[
                    msg("What this usage would cost at API prices. It is not your subscription bill."),
                    totals.unpriced > 0 && msg("{{count}} unpriced turns", { count: totals.unpriced, defaultValue_one: "{{count}} unpriced turn" }),
                  ].filter(Boolean).join(" ")}
                >
                  <button type="button" aria-label={msg("About this estimate")}><Info className="size-3" /></button>
                </Hint>
              )}
            </p>
            {data.pricesUpdating && <p className="usage-note" role="status">{msg("Updating model prices…")}</p>}
          </div>
          {providers.map(({ id, totals: values, chats }) => (
            <div key={id} className="usage-provider">
              <div>
                <i style={{ backgroundColor: look(id).color }} />
                <AgentIcon agent={id} className="size-4 shrink-0" />
                <span>{look(id).label}</span>
                <strong>{format(valueOf(values, metric))}</strong>
              </div>
              <small>
                {[
                  total > 0 && percent(valueOf(values, metric) / total),
                  metric === "cost" ? tokenCount(tokensOf(values)) : money(values.cost),
                  chatCount(chats),
                ].filter(Boolean).join(" · ")}
              </small>
            </div>
          ))}
        </div>
        <div className="usage-timeline">
          <h2>{heading}</h2>
          <UsageChart series={summary.series} providers={providers} metric={metric} look={look} />
        </div>
      </section>
      <section>
        <h2>{msg("Totals")}</h2>
        <dl className="usage-metrics">
          {[
            [msg("Processed tokens"), compact(tokensOf(totals))],
            [msg("Cached input"), compact(totals.cached)],
            [msg("Fresh input"), compact(totals.input)],
            [msg("Output"), compact(totals.output)],
            [msg("Turns"), totals.turns.toLocaleString(currentLanguage())],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </section>
      {parts.length > 0 && (
        <section>
          <h2>{metric === "cost" ? msg("Cost by type") : msg("Tokens by type")}</h2>
          <div className="usage-parts" aria-hidden="true">
            {parts.map(({ label, value, color }) => <i key={label} style={{ flexGrow: value, backgroundColor: color }} />)}
          </div>
          <ul className="usage-legend">
            {parts.map(({ label, value, color }) => (
              <li key={label}><i style={{ backgroundColor: color }} />{label} <strong>{format(value)}</strong></li>
            ))}
          </ul>
        </section>
      )}
      <UsageBreakdown summary={summary} metric={metric} hourly={hourly} look={look} />
      {provider && <UsageLimits data={data} />}
    </>
  );
}

export function UsageStatsPane() {
  const [provider, setProvider] = useState("");
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState<Metric>("cost");
  const card = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [shareError, setShareError] = useState("");
  const query = useQuery({
    queryKey: ["usage-stats", days, provider],
    queryFn: ({ signal }) => readStats(days, provider, signal),
    placeholderData: (previous) => previous,
    refetchInterval: ({ state }) => state.data?.pricesUpdating ? 2000 : false,
  });
  const stale = query.isPlaceholderData;
  const shownDays = useSettled(days, !stale);
  const shownProvider = useSettled(provider, !stale);
  async function save() {
    if (!card.current || saving) return;
    setSaving(true);
    setShareError("");
    try {
      const { toPng } = await import("html-to-image");
      const content = await toPng(card.current, {
        pixelRatio: 2,
        skipFonts: true,
        backgroundColor: getComputedStyle(card.current).backgroundColor,
      });
      if ((await saveUsageCard(content)) === "download") {
        const link = document.createElement("a");
        link.download = "soviff-usage.png";
        link.href = content;
        link.click();
      }
    } catch (e) {
      setShareError(String(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="usage-stats">
      <div className="usage-filters">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" aria-label={msg("Usage provider")} className="min-w-36 justify-between">
              {provider ? providerName(provider) : msg("All providers")}
              <ChevronDown className="ml-1 size-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuRadioGroup value={provider} onValueChange={setProvider}>
              {["", "codex", "claude", "antigravity"].map((key) => (
                <DropdownMenuRadioItem key={key} value={key} indicator="check">
                  {key ? providerName(key) : msg("All providers")}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="usage-filters-end">
          <SettingsSegmentedControl
            size="sm"
            ariaLabel={msg("Usage period")}
            value={days}
            onChange={setDays}
            options={[1, 7, 30, 90].map((value) => ({ value, label: value === 1 ? msg("24 h") : msg("{{n}} d", { n: value }) }))}
          />
          <SettingsSegmentedControl
            size="sm"
            ariaLabel={msg("Usage metric")}
            value={metric}
            onChange={setMetric}
            options={[{ value: "cost", label: msg("Cost") }, { value: "tokens", label: msg("Tokens") }]}
          />
          <Hint label={saving ? msg("Saving…") : msg("Save summary as PNG")}>
            <Button
              id="share-png"
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label={msg("Save summary as PNG")}
              aria-busy={saving}
              disabled={saving || !query.data || stale}
              onClick={save}
            >
              {saving ? <LoaderCircle className="size-4 animate-spin" /> : <Download className="size-4" />}
            </Button>
          </Hint>
        </div>
      </div>
      {query.isError && <p role="alert">{query.error.message}</p>}
      {query.isPending && (
        <Skeleton label={msg("Loading usage…")} className="usage-overview">
          <div className="grid content-start gap-5">{Array.from({ length: 3 }, (_, index) => <Bone key={index} className="h-10 rounded-md" />)}</div>
          <Bone className="h-60 w-full rounded-lg" />
        </Skeleton>
      )}
      {query.data && (
        <div aria-busy={stale} data-stale={stale || undefined}>
          <StatsContent
            key={shownProvider + shownDays}
            data={query.data}
            days={shownDays}
            provider={shownProvider}
            metric={metric}
            card={card}
            error={shareError}
          />
        </div>
      )}
    </div>
  );
}
