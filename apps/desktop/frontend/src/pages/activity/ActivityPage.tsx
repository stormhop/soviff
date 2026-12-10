import { useLanguage } from "../../shared/i18n/language";
import { currentLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { SelectField } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { memo, useState } from "react";
import {
  Bell,
  SquareTerminal,
  MessageSquareText,
  Search,
  FolderGit2,
  CheckCircle2,
  CircleAlert,
  CircleHelp,
  Inbox,
  CheckCheck,
} from "lucide-react";
import {
  useActivity,
  changeActivity,
  openTarget,
  reportError,
  type Activity,
} from "../../shared/api/activity";
import { api } from "../../shared/api/client";
import { VirtualizedList } from "../../shared/ui/virtualized-list";
import { useProjectsStore } from "../../entities/project/model/projects-store";
import { useWorkspacesStore } from "../../entities/workspace/model/workspaces-store";
import { AgentIcon } from "../../shared/ui/agent-icon";
import { Button } from "../../shared/ui/button";
import "./activity.css";

export function ApprovalButtons({
  id,
  question,
  open,
}: {
  id: string;
  question: boolean;
  open: () => void;
}) {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  async function respond(decision: string) {
    setBusy(true);
    try {
      await api("approval/respond", { id, decision });
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="activity-actions">
      {question ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (answer.trim()) void respond("answer:" + answer.trim());
          }}
        >
          <input
            aria-label={msg("Your answer")}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
          />
          <button disabled={busy || !answer.trim()}>{msg("Submit")}</button>
          <button type="button" onClick={open}>{msg("Open chat")}</button>
        </form>
      ) : (
        <button disabled={busy} onClick={() => void respond("allow")}>{msg("Allow")}</button>
      )}
      <button disabled={busy} onClick={() => void respond("deny")}>{msg("Deny")}</button>
    </div>
  );
}
function activityCopy(a: Activity) {
  return {
    ...a,
    title: a.kind === "bell" ? msg(a.title) : a.title,
    body: a.kind === "completed" || a.kind === "failed" ? msg(a.body) : a.body,
  };
}

function category(a: Activity) {
  if (a.resolvedAt) return "Done";
  if (["question", "approval"].includes(a.kind)) return "Needs you";
  if (a.kind.includes("failed")) return "Failed";
  return a.readAt ? "Done" : "To do";
}
export function WorkspaceLabel({ id }: { id: string }) {
  const w = useWorkspacesStore((s) => s.byId[id]);
  const p = useProjectsStore((s) => s.byId[w?.projectId]);
  return (
    <span>
      <FolderGit2
        size={12}
        style={{ display: "inline", verticalAlign: "middle" }}
      />{" "}
      {[p?.displayName, w?.displayName].filter(Boolean).join(" · ")}
    </span>
  );
}
const rowKey = (a: Activity) => a.id;
const ActivityRow = memo(function ActivityRow({
  a,
  selected,
  toggle,
  preview,
  active,
}: {
  a: Activity;
  selected: boolean;
  toggle: () => void;
  preview: () => void;
  active: boolean;
}) {
  useLanguage();
  const lane = category(a),
    Glyph =
      lane === "Needs you"
        ? CircleHelp
        : lane === "Failed"
          ? CircleAlert
          : a.kind === "bell"
            ? Bell
            : CheckCircle2;
  const open = () => openTarget(a.workspaceId, a.tabId);
  return (
    <article
      data-row-id={a.id}
      className="activity-row"
      data-state={lane}
      data-active={active}
      data-read={Boolean(a.readAt)}
    >
      <Checkbox
        aria-label={msg("Select ") + a.title}
        checked={selected}
        onCheckedChange={toggle}
      />
      <Glyph size={18} />
      <div className="activity-copy">
        <button className="activity-title" onClick={preview} aria-pressed={active}>
          {a.threadId && <AgentIcon agent={a.provider || "Agent"} />} {a.title}
        </button>
        <p>{a.body}</p>
        <small>
          <WorkspaceLabel id={a.workspaceId} /> ·{" "}
          <time dateTime={a.createdAt}>
            {new Date(a.createdAt).toLocaleString(currentLanguage())}
          </time>
        </small>
      </div>
      {lane === "Needs you" ? (
        <ApprovalButtons
          id={a.id.slice(9)}
          question={a.kind === "question"}
          open={open}
        />
      ) : (
        <button onClick={open}>{msg("Open")}</button>
      )}
    </article>
  );
});
export function ActivityPage() {
  const query = useActivity();
  const [detailId, setDetail] = useState("");
  const [width, setWidth] = useState(480);
  const [filter, setFilter] = useState("All"),
    [search, setSearch] = useState(""),
    [showRead, setShowRead] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [focusedRow, setFocusedRow] = useState<string>(),
    [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const workspaces = useWorkspacesStore((s) => s.byId),
    projects = useProjectsStore((s) => s.byId);
  const rows = (query.data ?? []).map(activityCopy).filter((a) => {
    const w = workspaces[a.workspaceId];
    return (
      (showRead || !a.readAt || filter === "Done") &&
      (filter === "All" || category(a) === filter) &&
      [a.title, a.body, w?.displayName, projects[w?.projectId]?.displayName]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase())
    );
  });
  const detail = rows.find((row) => row.id === detailId);
  return (
    <main className="activity-page flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-background pb-3">
      <aside className="activity-list relative flex min-h-0 shrink-0 flex-col border-r border-border" style={{ width }}>
        <div className="activity-toolbar">
          <label className="activity-search"><Search size={12} />
            <input type="search" aria-label={msg("Search activity")} placeholder={msg("Filter activity…")} value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <SelectField
            aria-label={msg("Activity status")}
            value={filter}
            onValueChange={setFilter}
            size="xs"
            options={["All", "Needs you", "To do", "Done", "Failed"].map((f) => ({
              value: f,
              label: msg(f),
            }))}
          />
        </div>
        <div className="activity-toolbar flex-wrap">
          <label className="whitespace-nowrap"><Checkbox checked={showRead} onCheckedChange={(checked) => setShowRead(checked === true)} />{msg(" Show read activity")}</label>
          <button className="ml-auto" onClick={() => void changeActivity("read-all")}><CheckCheck size={14} className="shrink-0" />{msg(" Mark all read")}</button>
        </div>
        {selected.length > 0 && (
          <div className="activity-toolbar flex-wrap">
            {selected.length}{msg(" selected")}{" "}
            {(["read", "unread", "clear"] as const).map((action) => (
              <button
                key={action}
                onClick={() => {
                  void changeActivity(action, selected);
                  setSelected([]);
                }}
              >
                {action === "clear" ? msg("Clear") : action === "read" ? msg("Mark as read") : msg("Mark as unread")}
              </button>
            ))}
          </div>
        )}
        <div
          className="activity-scroll"
          ref={setScroll}
          onFocusCapture={(e) =>
            setFocusedRow(
              e.target.closest<HTMLElement>("[data-row-id]")?.dataset.rowId,
            )
          }
        >
          {query.isError ? (
            <p role="alert">{String(query.error)}</p>
          ) : !rows.length ? (
            <div className="activity-empty">
              <Inbox />
              <h2>
                {query.isPending
                  ? msg("Loading activity…")
                  : filter === "All" && !search
                    ? msg("You’re all caught up")
                    : msg("No matching activity")}
              </h2>
            </div>
          ) : (
            <VirtualizedList
              scrollElement={scroll}
              rows={rows}
              activeRowKey={focusedRow}
              revealActiveRowOnKeyChangeOnly
              getRowKey={rowKey}
              estimateRowHeightPx={84}
              renderRow={(a) => (
                <ActivityRow
                  key={a.id}
                  a={a}
                  active={detailId === a.id}
                  preview={() => setDetail(a.id)}
                  selected={selected.includes(a.id)}
                  toggle={() =>
                    setSelected((ids) =>
                      ids.includes(a.id)
                        ? ids.filter((i) => i !== a.id)
                        : [...ids, a.id],
                    )
                  }
                />
              )}
            />
          )}
        </div>
        <div role="separator" aria-label={msg("Resize activity list")} aria-orientation="vertical" aria-valuenow={width} aria-valuemin={320} aria-valuemax={720} tabIndex={0}
          className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none"
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setWidth((w) => Math.min(720, Math.max(320, w + (e.key === "ArrowLeft" ? -16 : 16))));
            }
          }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              const left = e.currentTarget.parentElement!.getBoundingClientRect().left;
              setWidth(Math.min(720, Math.max(320, e.clientX - left)));
            }
          }}
        />
      </aside>
      <section className="min-w-0 flex-1 overflow-auto">
        {detail ? (
          <>
            <header className="flex flex-col gap-1 border-b border-border px-4 pt-2 pb-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold"><AgentIcon agent={detail.provider || "Agent"} />{detail.title}</h2>
              <small><WorkspaceLabel id={detail.workspaceId} /></small>
            </header>
            <div className="space-y-3 px-4 py-3 text-sm">
              <p className="whitespace-pre-wrap">{detail.body}</p>
              <Button variant="outline" size="sm" onClick={() => openTarget(detail.workspaceId, detail.tabId)}>{msg("Open workspace")}</Button>
            </div>
          </>
        ) : (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted-foreground">
            {rows.length ? <><SquareTerminal className="size-7" />{msg("Select an agent to view its activity")}</> : <><MessageSquareText className="size-7" />{msg("No activity yet.")}</>}
          </div>
        )}
      </section>
    </main>
  );
}
