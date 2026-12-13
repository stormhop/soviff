import { currentLanguage, useLanguage } from "../../shared/i18n/language";
import { msg } from "../../shared/i18n/use-translate";
import { useQuery } from "@tanstack/react-query";
import type { ThreadSnapshot } from "../../entities/session/model/types";
import { NativeChatPromptCard } from "../../widgets/native-chat/transcript/NativeChatPromptCard";
import { activityContext, activityCopy, activityStatuses, category } from "./events";
import { relativeTime } from "../../shared/lib/relative-time";
import { Checkbox } from "@/components/ui/checkbox";
import { memo, useState } from "react";
import {
  Bell,
  MessageSquareText,
  Search,
  Settings2,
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
  options = [],
  open,
}: {
  id: string;
  question: boolean;
  options?: string[];
  open: () => void;
}) {
  const [answer, setAnswer] = useState("");
  const [choice, setChoice] = useState("");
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
            if (choice || answer.trim())
              void respond("answer:" + (choice || answer.trim()));
          }}
        >
          {options.map((option) => (
            <button
              type="button"
              className="activity-option"
              key={option}
              aria-pressed={choice === option}
              onClick={() => {
                setChoice(option);
                setAnswer("");
              }}
            >
              {option}
            </button>
          ))}
          <input
            placeholder={msg("Your answer")}
            aria-label={msg("Your answer")}
            value={answer}
            onChange={(e) => {
              setAnswer(e.target.value);
              setChoice("");
            }}
          />
          <button type="submit" disabled={busy || (!choice && !answer.trim())}>
            {msg("Submit")}
          </button>
          <button type="button" onClick={open}>
            {msg("Open chat")}
          </button>
        </form>
      ) : (
        <button disabled={busy} onClick={() => void respond("allow")}>
          {msg("Allow")}
        </button>
      )}
      <button disabled={busy} onClick={() => void respond("deny")}>
        {question ? msg("Skip") : msg("Deny")}
      </button>
    </div>
  );
}
function eventKind(a: Activity) {
  if (a.kind === "question") return "Question";
  if (a.kind === "approval") return "Approval request";
  if (a.kind === "completed") return "Done";
  if (a.kind.startsWith("checks.")) return "CI";
  return category(a);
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
      {activityContext(p?.displayName, w?.displayName) || msg("Workspace")}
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

  return (
    <article
      data-row-id={a.id}
      className="activity-row"
      data-state={lane}
      data-kind={a.kind}
      data-active={active}
      data-read={Boolean(a.readAt)}
    >
      <Checkbox
        aria-label={msg("Select ") + a.title}
        checked={selected}
        onCheckedChange={toggle}
      />
      <button
        className="activity-title"
        onClick={preview}
        aria-pressed={active}
      >
        {a.threadId ? (
          <AgentIcon agent={a.provider || "Agent"} />
        ) : (
          <Glyph size={15} />
        )}
        <span>{a.kind === "question" && a.body ? a.body : a.title}</span>
      </button>
      <time dateTime={a.createdAt}>{relativeTime(a.createdAt)}</time>
      <small>
        <WorkspaceLabel id={a.workspaceId} />
        {a.kind === "question" && a.body ? " · " + a.title : ""}
      </small>
      <span className="activity-kind">{msg(eventKind(a))}</span>
    </article>
  );
});
function EventResponse({ event }: { event: Activity }) {
  const id = event.id.slice("approval:".length);
  const question = event.kind === "question";
  const open = () => openTarget(event.workspaceId, event.tabId);
  const [collapsed, setCollapsed] = useState(false);
  const details = useQuery({
    queryKey: ["activity", "approval", event.threadId, id],
    enabled: !!event.threadId,
    queryFn: async ({ signal }) => {
      const snapshot = await api<ThreadSnapshot>(
        "thread/get",
        { id: event.threadId },
        signal,
      );
      return snapshot.approvals?.find((approval) => approval.id === id) ?? null;
    },
  });
  const approval = details.data;
  if (approval?.questions?.length) {
    return (
      <>
        <NativeChatPromptCard
          approvals={[approval]}
          focused={false}
          collapsed={collapsed}
          onToggleCollapse={setCollapsed}
          respond={async (args) => {
            await api("approval/respond", args).catch(reportError);
          }}
          onCancel={async () => {
            await api("approval/cancel", { id }).catch(reportError);
          }}
        />
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            void api("approval/respond", { id, decision: "deny" }).catch(
              reportError,
            )
          }
        >
          {question ? msg("Skip") : msg("Deny")}
        </Button>
        <Button variant="outline" size="sm" onClick={open}>
          {msg("Open chat")}
        </Button>
      </>
    );
  }
  return (
    <>
      {!question && approval?.command && approval.command !== event.body && (
        <code className="w-full whitespace-pre-wrap">{approval.command}</code>
      )}
      <ApprovalButtons
        id={id}
        question={question}
        options={approval?.options}
        open={open}
      />
    </>
  );
}

export function ActivityPage() {
  const query = useActivity();
  const [detailId, setDetail] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [width, setWidth] = useState(380);
  const [filter, setFilter] = useState("All"),
    [search, setSearch] = useState(""),
    [showRead, setShowRead] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [focusedRow, setFocusedRow] = useState<string>(),
    [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const workspaces = useWorkspacesStore((s) => s.byId),
    projects = useProjectsStore((s) => s.byId);
  const matching = (query.data ?? []).map(activityCopy).filter((a) => {
    const w = workspaces[a.workspaceId];
    return (
      (filter === "All" || category(a) === filter) &&
      [a.title, a.body, w?.displayName, projects[w?.projectId]?.displayName]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase())
    );
  });
  const rows = showRead || filter === "Done" ? matching : matching.filter((a) => !a.readAt);
  const selectedIds = new Set(selected);
  const picked = selected.length ? rows.filter((row) => selectedIds.has(row.id)).map((row) => row.id) : [];
  const detail = rows.find((row) => row.id === detailId);
  const workspace = detail && workspaces[detail.workspaceId];
  const branch = workspace?.branch;
  const showBranch = branch && branch.toLowerCase() !== workspace.displayName.toLowerCase();
  return (
    <main className="rail-page activity-page flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-background flex-col">
      <header className="section-header event-header">
        <h1>{msg("Activity")}</h1>
        <span className="event-subtitle">
          {msg("Questions, approvals, completions, errors and CI")}
        </span>
        <Button
          size="toolbar"
          variant="outline"
          disabled={!query.data?.some((a) => !a.readAt)}
          onClick={() => void changeActivity("read-all")}
        >
          <CheckCheck size={14} />
          {msg("Mark all read")}
        </Button>
        <Button
          size="icon-toolbar"
          variant="ghost"
          aria-label={msg("Activity settings")}
          aria-expanded={showSettings}
          onClick={() => setShowSettings(!showSettings)}
        >
          <Settings2 size={15} />
        </Button>
      </header>
      <div className="activity-split">
        <aside
          className="activity-list relative flex min-h-0 shrink-0 flex-col border-r border-border"
          style={{ width }}
        >
          <div
            className="event-filters"
            role="group"
            aria-label={msg("Activity status")}
          >
            {activityStatuses.map((value) => (
              <button
                key={value}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {msg(value === "Needs you" ? "Needs You" : value === "To do" ? "Unread activity" : value === "Failed" ? "Errors" : value)}
              </button>
            ))}
            <button
              className="event-search-toggle"
              aria-label={msg("Search activity")}
              aria-expanded={showSearch}
              onClick={() => {
                setShowSearch(!showSearch);
                if (showSearch) setSearch("");
              }}
            >
              <Search size={14} />
            </button>
          </div>
          {showSearch && (
            <div className="activity-toolbar">
              <label className="activity-search">
                <Search size={12} />
                <input
                  autoFocus
                  type="search"
                  aria-label={msg("Search activity")}
                  placeholder={msg("Filter activity…")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
            </div>
          )}
          {showSettings && (
            <div className="activity-toolbar">
              <label>
                <Checkbox
                  checked={showRead}
                  onCheckedChange={(checked) => setShowRead(checked === true)}
                />
                {msg(" Show read activity")}
              </label>
            </div>
          )}
          {picked.length > 0 && (
            <div className="activity-toolbar flex-wrap">
              {msg("{{count}} selected", { count: picked.length })}
              {(["read", "unread", "clear"] as const).map((action) => (
                <button
                  key={action}
                  onClick={() => {
                    void changeActivity(action, picked);
                    setSelected([]);
                  }}
                >
                  {action === "clear"
                    ? msg("Clear")
                    : action === "read"
                      ? msg("Mark as read")
                      : msg("Mark as unread")}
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
                    : !query.data?.length
                      ? msg("No activity yet.")
                      : filter === "All" && !search
                        ? msg("You’re all caught up")
                        : msg("No matching activity")}
                </h2>
                {matching.length > 0 && (
                  <Button size="xs" className="mt-2" variant="outline" onClick={() => setShowRead(true)}>
                    {msg("Show read")}
                  </Button>
                )}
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
                    selected={selectedIds.has(a.id)}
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
          <div
            role="separator"
            aria-label={msg("Resize activity list")}
            aria-orientation="vertical"
            aria-valuenow={width}
            aria-valuemin={320}
            aria-valuemax={720}
            tabIndex={0}
            className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none"
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                setWidth((w) =>
                  Math.min(
                    720,
                    Math.max(320, w + (e.key === "ArrowLeft" ? -16 : 16)),
                  ),
                );
              }
            }}
            onPointerDown={(e) =>
              e.currentTarget.setPointerCapture(e.pointerId)
            }
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                const left =
                  e.currentTarget.parentElement!.getBoundingClientRect().left;
                setWidth(Math.min(720, Math.max(320, e.clientX - left)));
              }
            }}
          />
        </aside>
        <section className="activity-detail">
          {detail ? (
            <>
              <header>
                <h2 className="flex items-center gap-2 text-heading font-semibold">
                  <AgentIcon agent={detail.provider || "Agent"} />
                  {detail.kind === "question"
                    ? detail.body || detail.title
                    : detail.title}
                </h2>
                <small>
                  <WorkspaceLabel id={detail.workspaceId} /> ·{" "}
                  {showBranch && branch + " · "}
                  {new Date(detail.createdAt).toLocaleString(currentLanguage())}
                </small>
              </header>
              <div
                className="event-box"
                data-pending={category(detail) === "Needs you"}
              >
                <p className="whitespace-pre-wrap">
                  {detail.kind === "question" ? detail.title : detail.body}
                </p>
                {category(detail) === "Needs you" && (
                  <EventResponse key={detail.id} event={detail} />
                )}
                <Button
                  variant="outline"
                  size="toolbar"
                  className="h-auto min-h-7 max-w-full whitespace-normal"
                  onClick={() => openTarget(detail.workspaceId, detail.tabId)}
                >
                  {msg("Open workspace")}
                </Button>
              </div>
            </>
          ) : (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted-foreground">
              {rows.length ? (
                <>
                  <Inbox className="size-7" />
                  {msg("Select an event to see details")}
                </>
              ) : (
                <>
                  <MessageSquareText className="size-7" />
                  {msg("No event selected")}
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
