import { currentLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { RefreshIcon, useRefresh } from "@/components/ui/refresh-icon";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuSub,
  DropdownMenuSubTrigger, DropdownMenuSubContent, DropdownMenuRadioGroup, DropdownMenuRadioItem,
} from "@/components/ui/dropdown-menu";
import { RailPage, RailPageHeader } from "../rail-page/RailPage";
import { useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  Layers2,
  ListFilter,
  Play,
  Plus,
  Search,
} from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "../../shared/ui/toggle-group";
import { Button } from "../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "../../shared/ui/dialog";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import type { Provider } from "../../entities/provider/model/types";
import { api } from "../../shared/api/client";
import { openTarget } from "../../shared/api/activity";
import {
  changeAutomation,
  useAutomations,
  useRuns,
  type Automation,
  type AutomationRun,
} from "../../shared/api/automations";
import { AutomationEditor, weekdays } from "./AutomationEditor";
import "./automations.css";
const date = (v?: string) =>
  v && !v.startsWith("0001")
    ? new Date(v).toLocaleString(currentLanguage(), {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })
    : "—";
const schedule = (a: Automation) =>
  ["hourly", "daily", "weekdays", "weekly"].includes(a.trigger)
    ? msg(a.trigger === "weekly"
      ? weekdays[a.weekday]
      : a.trigger[0].toUpperCase() + a.trigger.slice(1)) +
    " · " +
    (a.trigger === "hourly" ? ":" + a.time.slice(-2) : a.time)
    : a.trigger;
const key = (r: { id: string }) => r.id;
function Status({ value }: { value: string }) {
  return (
    <span className="automation-status" data-status={value}>
      {value === "succeeded" ? "✓ " : value === "failed" ? "✗ " : ""}
      {msg(value)}
    </span>
  );
}
export function AutomationsPage() {
  const list = useAutomations(),
    projects = useProjectsStore((s) => s.byId),
    spaces = useWorkspacesStore((s) => s.byId);
  const providers = useQuery({
    queryKey: ["automation-providers"],
    queryFn: () => api<Provider[]>("agent/providers"),
  });
  const [id, select] = useState(""),
    [editor, edit] = useState<"create" | "template" | "edit" | null>(null),
    [confirm, remove] = useState(false);
  const [search, filter] = useState(""),
    [state, setState] = useState("All statuses"),
    [err, error] = useState(""),
    [busy, setBusy] = useState(false),
    [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [outcome, setOutcome] = useState(""),
    [agentFilter, setAgentFilter] = useState(""),
    [highlight, highlightRow] = useState("");
  const [sort, setSort] = useState("name"),
    [direction, reverse] = useState(1);
  const [view, setView] = useState("automations");
  const history = useQueries({
    queries: (view === "runs" && !id ? list.data ?? [] : []).filter((a) => a.lastRun).map((a) => ({
      queryKey: ["automations", "runs", a.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => api<AutomationRun[]>("automations/runs", { id: a.id }, signal),
    })),
  });
  const allRuns = history.flatMap((result) => result.data ?? []).sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));
  const selected = list.data?.find((a) => a.id === id),
    runs = useRuns(selected?.id ?? "");
  const location = (a: Automation) =>
    a.workspaceMode === "existing"
      ? (spaces[a.workspaceId]?.displayName ?? "Existing workspace")
      : "New worktree";
  const { refresh, refreshing } = useRefresh(() => Promise.all([list.refetch(), ...history.map((query) => query.refetch())]));
  const rows = (list.data ?? [])
    .filter(
      (a) =>
        (!outcome || (a.lastRun?.status ?? "never") === outcome) &&
        (!agentFilter || a.agent === agentFilter) &&
        (state === "All statuses" || (state === "Enabled") === a.enabled) &&
        [a.name, a.prompt, projects[a.projectId]?.displayName]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase()),
    )
    .sort(
      (a, b) =>
        direction *
        (sort === "name"
          ? a.name.localeCompare(b.name)
          : (a.lastRun?.scheduledAt ?? "").localeCompare(
            b.lastRun?.scheduledAt ?? "",
          )),
    );
  function order(by: string) {
    reverse(by === sort ? -direction : by === "name" ? 1 : -1);
    setSort(by);
  }
  async function act(action: string, target: string) {
    if (busy) return;
    setBusy(true);
    error("");
    try {
      await changeAutomation(action, target);
      if (action === "delete") {
        select("");
        remove(false);
      }
    } catch (e) {
      error(String(e));
    } finally {
      setBusy(false);
    }
  }
  function runButton(a: Automation, label = "Run Now") {
    return (
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => act("run-now", a.id)}
      >
        <Play size={12} />
        {msg(label)}
      </Button>
    );
  }
  function automationRow(a: Automation) {
    return (
      <div
        className="automation-grid automation-row"
        data-highlight={a.id === highlight}
      >
        <button onClick={() => select(a.id)}>{a.name}</button>
        <span>{projects[a.projectId]?.displayName ?? msg("Unavailable")}</span>
        <span>{schedule(a)}</span>
        <span>{location(a)}</span>
        <span>
          {a.lastRun ? (
            <>
              {date(a.lastRun.scheduledAt)} <Status value={a.lastRun.status} />
            </>
          ) : (
            msg("Never")
          )}
        </span>
        <span>{date(a.nextRun)}</span>
        <span>
          <Status value={a.enabled ? "Enabled" : "Paused"} />
        </span>
        {runButton(a)}
      </div>
    );
  }
  function runRow(r: AutomationRun) {
    return (
      <div className="automation-run-grid automation-row">
        <span>{date(r.scheduledAt)}{!selected && <button className="block text-xs text-muted-foreground" onClick={() => select(r.automationId)}>{list.data?.find((a) => a.id === r.automationId)?.name}</button>}</span>
        <span>{r.manual ? msg("Run Now") : msg("Scheduled")}</span>
        <div>
          <Status value={r.status} />
          {r.reason && <small>{r.reason}</small>}
        </div>
        <span>{spaces[r.workspaceId]?.displayName ?? "—"}</span>
        <span>{r.costKnown ? "$" + r.costUSD.toFixed(2) : "—"}</span>
        <div>
          {r.threadId && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => openTarget(r.workspaceId, "chat:" + r.threadId)}
            >
              {msg("Open")}
            </Button>
          )}{" "}
          {selected &&
            r.endedAt &&
            !r.endedAt.startsWith("0001") &&
            runButton(selected, "Rerun")}
        </div>
      </div>
    );
  }
  const runHeader = (
    <div className="automation-run-grid automation-head">
      {["Time", "Triggered", "Result", "Workspace", "Spend", ""].map(
        (n) => (
          <span key={n}>{msg(n)}</span>
        ),
      )}
    </div>
  );
  const filterCount = [state !== "All statuses", outcome, agentFilter].filter(Boolean).length;
  const ready = (providers.data ?? []).filter((p) => p.ready);
  return (
    <RailPage className="automations-page">
      {selected ? (
        <div className="automation-detail min-h-0 overflow-auto px-(--rail-page-gutter) py-3" ref={setScroll}>
          <button className="automation-back" onClick={() => select("")}>
            <ChevronLeft size={14} />{msg("Automations")}</button>
          <header>
            <h1>{selected.name}</h1>
            <Status value={selected.enabled ? "Enabled" : "Paused"} />
            <div className="automation-actions">
              {runButton(selected)}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => act(selected.enabled ? "pause" : "resume", id)}
              >
                {selected.enabled ? msg("Pause") : msg("Enable")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => edit("edit")}>{msg("Edit automation")}</Button>
            </div>
          </header>
          <dl>
            {Object.entries({
              Project: projects[selected.projectId]?.displayName,
              Schedule: schedule(selected),
              "Run location": location(selected),
              Session:
                selected.sessionMode === "fresh"
                  ? msg("Fresh each run")
                  : msg("Reuse live session"),
              Agent: selected.agent,
              Model: selected.model || msg("Agent default"),
              Permissions: selected.permissionMode,
              "Next run": date(selected.nextRun),
              Timezone: selected.timezone || msg("System timezone"),
              "Missed-run grace": selected.missedRunGraceSec + " s",
              "Run timeout": selected.timeoutSec + " s",
              Precheck: selected.precheck
                ? selected.precheck + " (" + selected.precheckTimeoutSec + " s)"
                : "None",
              Prompt: selected.prompt,
            }).map(([n, v]) => (
              <div key={n}>
                <dt>{msg(n)}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <h2>{msg("Runs")}</h2>
          {runHeader}
          <VirtualizedList
            rows={runs.data ?? []}
            getRowKey={key}
            renderRow={runRow}
            scrollElement={scroll}
            estimateRowHeightPx={46}
          />
          {runs.data?.length === 0 && <p>{msg("No runs yet.")}</p>}
          <Button
            size="sm"
            variant="outline"
            className="automation-delete"
            onClick={() => remove(true)}
          >
            {msg("Delete automation")}
          </Button>
        </div>
      ) : (
        <>
          <RailPageHeader title={msg("Automations")} count={list.isSuccess ? list.data?.length ?? 0 : undefined}>
            <Button size="icon-toolbar" variant="ghost" aria-label={msg("Refresh automations")} aria-busy={refreshing} disabled={refreshing} onClick={() => void refresh()}><RefreshIcon busy={refreshing} size={14} /></Button>
            <Button
              size="sm"
              variant="outline"
              disabled={providers.isLoading}
              onClick={() => edit("template")}
            >
              <Layers2 size={14} />{msg("Start from a template")}</Button>
            <Button
              size="sm"
              disabled={providers.isLoading}
              onClick={() => edit("create")}
            >
              <Plus size={14} />{msg("Create automation")}</Button>
          </RailPageHeader>
          <div className="automation-tools">
            <ToggleGroup type="single" size="sm" variant="underline" value={view} onValueChange={(next) => next && setView(next)} aria-label={msg("Automation views")}>
              <ToggleGroupItem value="automations">{msg("Automations")}</ToggleGroupItem>
              <ToggleGroupItem value="runs">{msg("Runs")}</ToggleGroupItem>
            </ToggleGroup>
            {view === "automations" && <>
              <label>
                <Search size={14} />
                <input
                  aria-label={msg("Search automations")}
                  placeholder={msg("Search automations…")}
                  value={search}
                  onChange={(e) => {
                    filter(e.target.value);
                    highlightRow("");
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.altKey ||
                      e.ctrlKey ||
                      e.metaKey ||
                      e.shiftKey ||
                      e.nativeEvent.isComposing
                    )
                      return;
                    const index = rows.findIndex((a) => a.id === highlight);
                    if (e.key === "Enter" && index >= 0) select(rows[index].id);
                    if (
                      rows.length &&
                      (e.key === "ArrowDown" || e.key === "ArrowUp")
                    ) {
                      e.preventDefault();
                      const next =
                        e.key === "ArrowDown"
                          ? Math.min(index + 1, rows.length - 1)
                          : Math.max(index - 1, 0);
                      highlightRow(rows[next].id);
                    }
                  }}
                />
              </label>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost-muted">
                    <ListFilter className="size-3.5" />{msg("Filter")}{filterCount > 0 && <span className="tabular-nums">{filterCount}</span>}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-48">
                  {[
                    { label: msg("Status"), value: state, change: setState, options: ["All statuses", "Enabled", "Paused"].map((n) => [n, n]) },
                    { label: msg("Last run"), value: outcome, change: setOutcome, options: [["", "All outcomes"], ["succeeded", "Succeeded"], ["failed", "Failed"], ["never", "Never ran"]] },
                    { label: msg("Agent"), value: agentFilter, change: setAgentFilter, options: [["", "All agents"], ...Array.from(new Set(list.data?.map((a) => a.agent))).map((id) => [id, providers.data?.find((p) => p.id === id)?.name ?? id])] },
                  ].map((filter) => (
                    <DropdownMenuSub key={filter.label}>
                      <DropdownMenuSubTrigger>{filter.label}</DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="max-h-80 overflow-y-auto scrollbar-sleek">
                        <DropdownMenuRadioGroup value={filter.value} onValueChange={filter.change}>
                          {filter.options.map(([value, label]) => (
                            <DropdownMenuRadioItem key={value} value={value}>{filter.change === setAgentFilter && value ? label : msg(label)}</DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu></>}
          </div>
          <div ref={setScroll} className="min-h-0 flex-1 overflow-auto">
            {view === "runs" ? <>
              {runHeader}
              <VirtualizedList rows={allRuns} getRowKey={key} renderRow={runRow} scrollElement={scroll} estimateRowHeightPx={46} />
              {history.some((r) => r.isError) && <p role="alert">{String(history.find((r) => r.error)?.error)}</p>}
              {list.isSuccess && history.every((r) => r.isSuccess) && !allRuns.length && <div className="automation-empty">{msg("No runs yet.")}</div>}
            </> : <>
              {rows.length > 0 && <div className="automation-grid automation-head">
                <button onClick={() => order("name")}>{msg("Name")}</button>
                <span>{msg("Project")}</span>
                <span>{msg("Schedule")}</span>
                <span>{msg("Run location")}</span>
                <button onClick={() => order("last")}>{msg("Last run")}</button>
                <span>{msg("Next run")}</span>
                <span>{msg("Status")}</span>
                <span />
              </div>}
              <VirtualizedList
                rows={rows}
                activeRowKey={highlight}
                getRowKey={key}
                renderRow={automationRow}
                scrollElement={scroll}
                estimateRowHeightPx={50}
              />
              {!rows.length && !list.isLoading && (
                <div className="automation-empty">
                  <p className="text-sm text-foreground">
                    {list.data?.length
                      ? msg("No matching automations")
                      : msg("No automations yet")}
                  </p>
                </div>
              )}
            </>}
          </div>
        </>
      )}
      {(err || list.error || runs.error || providers.error) && (
        <p role="alert">
          {err || String(list.error ?? runs.error ?? providers.error)}
        </p>
      )}
      {editor && (
        <AutomationEditor
          initial={editor === "edit" ? selected : undefined}
          providers={ready}
          withTemplate={editor === "template"}
          close={() => edit(null)}
          saved={(id) => {
            edit(null);
            select(id);
          }}
        />
      )}
      <Dialog open={confirm} onOpenChange={remove}>
        <DialogContent>
          <DialogTitle>{msg("Delete ")}{selected?.name}?</DialogTitle>
          <DialogDescription>{msg("This stops active runs and removes the automation and its run history.")}</DialogDescription>
          <footer>
            <Button variant="outline" onClick={() => remove(false)}>{msg("Cancel")}</Button>
            <Button disabled={busy} onClick={() => act("delete", id)}>{msg("Delete")}</Button>
          </footer>
        </DialogContent>
      </Dialog>
    </RailPage>
  );
}
