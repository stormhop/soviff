import { Bone, Skeleton } from "../../../../shared/ui/skeleton";
import { SettingsSegmentedControl } from "../SettingsSegmentedControl";
import { currentLanguage } from "../../../../shared/i18n/language";
import { msg, t } from "../../../../shared/i18n/use-translate";
import { Button } from "../../../../shared/ui/button";
import { Hint } from "../../../../shared/ui/Hint";
import { UsageMeter } from "../../../../widgets/status-bar/UsageMeter";
import { useSettled } from "../../../../shared/lib/use-settled";
import { useSettingsStore } from "../../../../entities/settings/model/settings-store";
import { localizeQuotaLabel, quotaPeriodLabel } from "../../../../widgets/status-bar/usage-format";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { StatCard } from "./StatCard";
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Download, LoaderCircle } from "lucide-react";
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
  providerColors,
  sources,
  summarize,
} from "./usage-summary";
import "./usage-stats.css";

function Breakdown({
  title,
  id,
  values,
  providers,
}: {
  title: string;
  id: string;
  values: Map<string, number>;
  providers?: Map<string, string>;
}) {
  const [offset, setOffset] = useState(0);
  const entries = [...values].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );
  return (
    <section>
      <h2 id={id}>{title}</h2>
      <div className="usage-ranking">
        {entries.slice(offset, offset + 12).map(([key, n]) => (
          <div key={key}>
            <span>{key}</span>
            <div className="usage-rank-track">
              <i
                style={{
                  width: (n / (entries[0][1] || 1)) * 100 + "%",
                  backgroundColor: providerColors[providers?.get(key) ?? ""],
                }}
              />
            </div>
            <strong>{compact(n)}</strong>
          </div>
        ))}
        {!entries.length && <small>{msg("No usage in this period.")}</small>}
      </div>
      {entries.length > 12 && (
        <div className="usage-history-nav">
          <Button
            size="xs"
            variant="outline"
            disabled={offset === 0}
            onClick={() => setOffset(offset - 12)}
          >
            {msg("Previous")}
          </Button>
          <span>
            {offset + 1}–{Math.min(offset + 12, entries.length)}
            {msg(" of")} {entries.length}
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={offset + 12 >= entries.length}
            onClick={() => setOffset(offset + 12)}
          >
            {msg("Next")}
          </Button>
        </div>
      )}
    </section>
  );
}
function windowName(w: UsageWindow) {
  return w.label ? localizeQuotaLabel(w.label) : quotaPeriodLabel(w);
}
const timestamp = (value: number) =>
  new Date(value * 1000).toLocaleString(currentLanguage(), {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
function Limits({ data }: { data: Stats }) {
  const remaining = useSettingsStore((state) => state.settings.usageRemaining);
  const [page, setPage] = useState(0);
  const history = data.history || [];
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(history.length / 12) - 1),
  );
  return (
    <section className="usage-limits">
      <header>
        <h2>{msg("Account limits")}</h2>
        <small>
          {data.account === "System profile"
            ? msg("System default")
            : data.account}
        </small>
      </header>
      {data.windows?.length ? (
        data.windows.map((w, index) => (
          <div className="usage-window" key={index}>
            <span>{windowName(w)}</span>
            <UsageMeter
              value={remaining ? 100 - w.usedPercent : w.usedPercent}
              usedPercent={w.usedPercent}
              label={windowName(w)}
              className="w-full h-1.5"
            />
            <strong>
              {Math.round(remaining ? 100 - w.usedPercent : w.usedPercent)}
              {msg(remaining ? "% remaining" : "% used")}
            </strong>
            <small>
              {w.resetsAt > 0
                ? msg("Resets ") + timestamp(w.resetsAt)
                : msg("Reset unavailable")}
            </small>
          </div>
        ))
      ) : (
        <small>{msg("No current quota reading.")}</small>
      )}
      <details>
        <summary>
          {msg("Window history (")}
          {data.history?.length || 0})
        </summary>
        <div className="usage-history">
          {history.slice(current * 12, (current + 1) * 12).map((w) => (
            <div key={w.windowDurationMins + "-" + w.resetsAt}>
              {windowName(w)} · {Math.round(w.usedPercent)}
              {msg("% used · Reset")} {timestamp(w.resetsAt)}
            </div>
          ))}
          {!data.history?.length && (
            <small>{msg("No windows recorded in this period.")}</small>
          )}
        </div>
        {history.length > 12 && (
          <div className="usage-history-nav">
            <Button
              size="xs"
              variant="outline"
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              {msg("Newer")}
            </Button>
            <span>
              {current + 1} / {Math.ceil(history.length / 12)}
            </span>
            <Button
              size="xs"
              variant="outline"
              disabled={(current + 1) * 12 >= history.length}
              onClick={() => setPage(current + 1)}
            >
              {msg("Older")}
            </Button>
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
  card,
  error,
}: {
  data: Stats;
  days: number;
  provider: string;
  card: React.RefObject<HTMLDivElement | null>;
  error: string;
}) {
  const summary = useMemo(() => summarize(data, days), [data, days]);
  const { totals } = summary;
  const period = msg("{{scope}} · Last {{count}} days", {
    scope: provider ? providerName(provider) : msg("All providers"),
    count: days,
  });
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <div className="usage-export" aria-hidden="true">
        <div ref={card} className="usage-export-card">
          <h2>{msg("Soviff · Stats & Usage")}</h2>
          <p>{period}</p>
          <strong>
            {compact(totals.tokens)}
            {msg(" tokens")}
          </strong>
          <p>
            {data.chats}
            {msg(" chats · ")}
            {totals.turns}
            {msg(" turns")}
          </p>
          <p>
            {msg("Est. cost ")}
            {estimate(totals)}
          </p>
          <small>{sources(totals)}</small>
        </div>
      </div>
      <div>
        <div className="usage-metrics">
          <StatCard label={msg("Tokens")} value={compact(totals.tokens)} />
          <StatCard
            label={msg("Chats")}
            value={data.chats.toLocaleString(currentLanguage())}
          />
          <StatCard
            label={msg("Turns")}
            value={totals.turns.toLocaleString(currentLanguage())}
          />
          <StatCard label={msg("Est. cost")} value={estimate(totals)} />
        </div>
        <small className="usage-sources">
          {sources(totals) || msg("No completed turns in this period.")}
        </small>
      </div>
      {provider && <Limits data={data} />}
      <DailyChart {...summary} />
      {!!summary.providers.length && (
        <div className="usage-breakdowns">
          <Breakdown
            id="by-model"
            title={msg("By model")}
            values={summary.models}
            providers={summary.modelProviders}
          />
          <Breakdown
            id="by-project"
            title={msg("By project")}
            values={summary.projects}
          />
        </div>
      )}
      <section>
        <h2 id="recent-sessions">{msg("Recent sessions")}</h2>
        <div className="usage-table">
          {data.sessions.length > 0 && (
            <table>
              <thead>
                <tr>
                  {["Chat", "Workspace", "Model", "Tokens", "Est. cost"].map(
                    (x) => (
                      <th key={x}>{msg(x)}</th>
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
                        {s.title || msg("Untitled chat")}
                      </button>
                    </td>
                    <td>{s.workspace || msg("Unknown")}</td>
                    <td>{s.model || msg("Unknown")}</td>
                    <td>{compact(s.tokens)}</td>
                    <td>
                      {estimate(s)}
                      <small>{sources(s)}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!data.sessions.length && (
            <p>{msg("No recent sessions in this period.")}</p>
          )}
        </div>
      </section>
    </>
  );
}
export function UsageStatsPane() {
  const [provider, setProvider] = useState(""),
    [days, setDays] = useState(30);
  const card = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false),
    [shareError, setShareError] = useState("");
  const query = useQuery({
    queryKey: ["usage-stats", days, provider],
    queryFn: ({ signal }) => readStats(days, provider, signal),
    placeholderData: (previous) => previous,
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
        <SettingsSegmentedControl
          size="sm"
          ariaLabel={msg("Usage period")}
          value={days}
          onChange={setDays}
          options={[7, 30, 90].map((value) => ({
            value,
            label: msg("{{n}} d", { n: value }),
          }))}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              aria-label={msg("Usage provider")}
              className="min-w-36 justify-between"
            >
              {provider ? providerName(provider) : msg("All providers")}
              <ChevronDown className="ml-1 size-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuRadioGroup
              value={provider}
              onValueChange={setProvider}
            >
              {["", "codex", "claude", "antigravity"].map((key) => (
                <DropdownMenuRadioItem key={key} value={key} indicator="check">
                  {key ? providerName(key) : msg("All providers")}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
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
            {saving ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
          </Button>
        </Hint>
      </div>
      {query.isError && <p role="alert">{query.error.message}</p>}
      {query.isPending && (
        <Skeleton label={msg("Loading usage…")} className="grid gap-4">
          <div className="grid grid-cols-4 gap-3">{Array.from({ length: 4 }, (_, index) => <Bone key={index} className="h-16 rounded-lg" />)}</div>
          <Bone className="h-44 w-full rounded-lg" />
        </Skeleton>
      )}
      {query.data && (
        <div aria-busy={stale} data-stale={stale || undefined}>
          <StatsContent
            key={shownProvider + shownDays}
            data={query.data}
            days={shownDays}
            provider={shownProvider}
            card={card}
            error={shareError}
          />
        </div>
      )}
    </div>
  );
}
