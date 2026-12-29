import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, ChevronUp, Inbox, MailOpen, Trash2 } from "lucide-react";
import type { Space } from "../../../../entities/session/model/generated";
import { SpaceIcon } from "../../../../entities/space/ui/SpaceIcon";
import { spaceName } from "../../../../entities/space/model/spaces";
import type { Activity } from "../../../../shared/api/activity";
import { api } from "../../../../shared/api/client";
import { relativeTime } from "../../../../shared/lib/relative-time";
import { msg } from "../../../../shared/i18n/use-translate";
import { ApprovalButtons } from "../ApprovalButtons";
import { eventAgent, EventBrand, eventGlyph, eventSummary, statusParts, Transition } from "./EventParts";
import { activityCopy } from "../../../../pages/activity/events";
import { currentLanguage } from "../../../../shared/i18n/language";
import { SkeletonRows } from "../../../../shared/ui/skeleton";
import "./event.css";

export type EventDetailsProps = {
  item?: Activity;
  inspecting?: boolean;
  context: string;
  space?: Space;
  canPrev: boolean;
  canNext: boolean;
  onMove: (step: number) => void;
  onLaunch: (item: Activity) => void;
  onRelated: (item: Activity) => void;
  onToggleRead: (item: Activity) => void;
  onClear: (id: string) => void;
  onBack: () => void;
};

function fullDate(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleString(currentLanguage(), {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function RelatedEvent({
  item,
  now,
  onRelated,
}: {
  item: Activity;
  now: number;
  onRelated: (item: Activity) => void;
}) {
  const Glyph = eventGlyph(item.kind);
  return (
    <button type="button" className="inbox-related-row" onClick={() => onRelated(item)}>
      <span className="inbox-related-mark">
        <Glyph aria-hidden="true" />
      </span>
      <span className="inbox-related-copy">
        <span className="inbox-related-heading">
          <strong>{item.actor || item.service || (item.provider ? eventAgent(item) : msg("Activity"))}</strong>
          <span>{eventSummary(item)}</span>
        </span>
        {statusParts(item) ? (
          <Transition item={item} />
        ) : (
          item.body && <span className="inbox-related-body">{item.body}</span>
        )}
      </span>
      <time dateTime={item.createdAt}>{relativeTime(item.createdAt, now)}</time>
    </button>
  );
}

export function EventDetails({
  item,
  inspecting,
  context,
  space,
  canPrev,
  canNext,
  onMove,
  onLaunch,
  onRelated,
  onToggleRead,
  onClear,
  onBack,
}: EventDetailsProps) {
  const related = useQuery({
    queryKey: ["activity", "related", item?.id],
    queryFn: ({ signal }) => api<Activity[]>("activity/related", { id: item?.id ?? "" }, signal),
    enabled: !!item?.id,
  });
  const unresolved = !!item && !item.resolvedAt && (item.kind === "question" || item.kind === "approval");
  const target =
    item?.service === "Jira"
      ? "Open in Jira"
      : item?.service === "GitLab" && item.item?.startsWith("!")
        ? "Open merge request"
        : item?.service === "GitHub" && item.url?.includes("/pull/")
          ? "Open pull request"
          : item?.service || !item?.threadId
            ? "Open"
            : "Open chat";
  const itemKey = context || item?.item;
  const initials = item?.actor
    ?.trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
  const other = related.data?.filter((entry) => entry.id !== item?.id) ?? [];
  return (
    <section className="inbox-details" aria-label={msg("Event details")}>
      <header className="inbox-detailbar">
        <button
          type="button"
          className="inbox-detail-back"
          data-related={inspecting || undefined}
          aria-label={msg("Back to inbox list")}
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
          <span>{msg("Back")}</span>
        </button>
        {item ? (
          <>
            <EventBrand item={item} />
            <strong className="inbox-detail-source">{item.service || eventAgent(item)}</strong>
            <span className="inbox-detail-separator">/</span>
            <span className="inbox-detail-key">{itemKey}</span>
            <span className="inbox-detail-spacer" />
            <button type="button" aria-label={msg("Previous event")} disabled={!canPrev} onClick={() => onMove(-1)}>
              <ChevronUp aria-hidden="true" />
            </button>
            <button type="button" aria-label={msg("Next event")} disabled={!canNext} onClick={() => onMove(1)}>
              <ChevronDown aria-hidden="true" />
            </button>
            {!unresolved && (
              <button type="button" aria-label={msg("Clear")} onClick={() => onClear(item.id)}>
                <Trash2 aria-hidden="true" />
              </button>
            )}
          </>
        ) : (
          <span>{msg("Event details")}</span>
        )}
      </header>
      {!item ? (
        <div className="inbox-details-empty">
          <Inbox aria-hidden="true" />
          <strong>{msg("Select an event")}</strong>
        </div>
      ) : (
        <div className="inbox-details-scroll scrollbar-sleek" key={item.id}>
          <article className="inbox-letter">
            <div className="inbox-detail-crumbs">
              {space && <SpaceIcon space={space} />}
              <span>{space ? spaceName(space) : msg("Workspace")}</span>
              <span aria-hidden="true">/</span>
              <strong>{itemKey}</strong>
              {!item.readAt && !unresolved && (
                <span className="inbox-detail-new">
                  <i aria-hidden="true" />
                  {msg("New event")}
                </span>
              )}
            </div>
            <h2>{item.title}</h2>
            <div className="inbox-detail-author">
              <span className="inbox-detail-avatar">{initials || <EventBrand item={item} boxed />}</span>
              <span className="inbox-detail-author-copy">
                <strong>{item.actor || item.service || eventAgent(item)}</strong>
                <span>{eventSummary(item)}</span>
              </span>
              <time dateTime={item.createdAt}>{fullDate(item.createdAt)}</time>
            </div>
            {statusParts(item) ? (
              <div className="inbox-detail-transition">
                <Transition item={item} />
              </div>
            ) : (
              item.body && item.kind !== "completed" && <p className="inbox-detail-body">{item.body}</p>
            )}
            {unresolved && (
              <div className="inbox-detail-approval">
                <ApprovalButtons
                  id={item.id.slice(9)}
                  question={item.kind === "question"}
                  open={() => onLaunch(item)}
                />
              </div>
            )}
            <div className="inbox-detail-actions">
              {!(unresolved && item.kind === "question") && (
                <button type="button" className="inbox-detail-primary" onClick={() => onLaunch(item)}>
                  {msg(target)}
                  <ArrowUpRight aria-hidden="true" />
                </button>
              )}
              {!unresolved && (
                <button type="button" onClick={() => onToggleRead(item)}>
                  {item.readAt ? <MailOpen aria-hidden="true" /> : <Check aria-hidden="true" />}
                  {msg(item.readAt ? "Mark as unread" : "Mark as read")}
                </button>
              )}
            </div>
            {related.isPending ? (
              <SkeletonRows label={msg("Loading related events")} rows={2} icon detail />
            ) : related.isError ? (
              <div className="inbox-related-error" role="alert">
                <span>{msg("Could not load event history.")}</span>
                <button type="button" onClick={() => void related.refetch()}>
                  {msg("Retry")}
                </button>
              </div>
            ) : other.length ? (
              <section className="inbox-related" aria-label={msg("Related events")}>
                <h3>
                  {item.service === "Jira"
                    ? msg("Other events for this issue")
                    : item.threadId
                      ? msg("More in this chat")
                      : msg("Related events")}
                  <small>{other.length}</small>
                </h3>
                <div>
                  {other.map((entry) => (
                    <RelatedEvent
                      key={entry.id}
                      item={activityCopy(entry)}
                      now={Date.now()}
                      onRelated={onRelated}
                    />
                  ))}
                </div>
              </section>
            ) : null}
          </article>
        </div>
      )}
      <footer className="inbox-shortcuts">
        {inspecting ? (
          <span>
            <kbd>Esc</kbd> {msg("Back")}
          </span>
        ) : (
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {msg("Select")}
          </span>
        )}
        <span>
          <kbd>↵</kbd> {msg("Open")}
        </span>
        <span>
          <kbd>M</kbd> {msg("Read status")}
        </span>
      </footer>
    </section>
  );
}
