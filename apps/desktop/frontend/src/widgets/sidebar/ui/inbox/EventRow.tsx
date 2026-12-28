import { memo } from "react";
import { Check, ChevronDown, ChevronUp, MailOpen, X } from "lucide-react";
import type { Space } from "../../../../entities/session/model/generated";
import type { Activity } from "../../../../shared/api/activity";
import { spaceName } from "../../../../entities/space/model/spaces";
import { relativeTime } from "../../../../shared/lib/relative-time";
import { Checkbox } from "../../../../shared/ui/checkbox";
import { msg } from "../../../../shared/i18n/use-translate";
import { ApprovalButtons } from "../ApprovalButtons";
import { eventAgent, EventBrand, eventGlyph, eventSummary, statusParts, Transition } from "./EventParts";
import "./event.css";

export type EventRowProps = {
  item: Activity;
  context: string;
  space?: Space;
  now: number;
  wide: boolean;
  selected: boolean;
  picked: boolean;
  picking: boolean;
  groupCount: number;
  expanded: boolean;
  onOpen: (item: Activity) => void;
  onTogglePick: (id: string, range: boolean) => void;
  onToggleRead: (item: Activity) => void;
  onClear: (id: string) => void;
  onFold: (id: string) => void;
};

export const EventRow = memo(function EventRow({
  item,
  context,
  space,
  now,
  wide,
  selected,
  picked,
  picking,
  groupCount,
  expanded,
  onOpen,
  onTogglePick,
  onToggleRead,
  onClear,
  onFold,
}: EventRowProps) {
  const needsYou = !item.resolvedAt && (item.kind === "question" || item.kind === "approval");
  const unread = needsYou || !item.readAt;
  const parts = statusParts(item);
  const Glyph = eventGlyph(item.kind);
  const compact = !item.service && item.kind === "completed" && !unread;
  const area = space && spaceName(space);
  const title = <span className="inbox-row-title">{item.title}</span>;
  const meta = [item.service && wide ? item.service : "", context || item.item, wide && item.service && area]
    .filter(Boolean)
    .join(" · ");
  const place = [area, !item.service && context].filter(Boolean).join(" · ");
  const tone =
    item.kind.includes("failed") || item.kind === "service.conflict"
      ? "failed"
      : needsYou
        ? "waiting"
        : ["service.review", "service.mention"].includes(item.kind)
          ? "review"
          : undefined;

  return (
    <div
      role="listitem"
      data-activity-inbox-key={item.id}
      className="inbox-row-wrap"
      data-inbox-unread={unread || undefined}
      data-inbox-selected={selected || picked || undefined}
      data-wide={wide || undefined}
      data-compact={compact || undefined}
      data-tone={tone}
      data-picking={picking || undefined}
    >
      <div
        role="button"
        tabIndex={0}
        aria-current={selected ? "true" : undefined}
        data-worktree-card-selected={selected || picked ? "true" : undefined}
        className={
          "inbox-row" +
          (unread ? " inbox-row-unread" : "") +
          (selected ? " inbox-row-selected" : "") +
          (picked ? " inbox-row-picked" : "")
        }
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("button,input,form,[role=checkbox]")) return;
          onOpen(item);
        }}
        onKeyDown={(event) => {
          if (
            (event.key === "Enter" || event.key === " ") &&
            !(event.target instanceof Element && event.target.closest("button,input,form,[role=checkbox]"))
          ) {
            event.preventDefault();
            onOpen(item);
          }
        }}
      >
        <span className="inbox-row-mark" aria-hidden="true">
          <EventBrand item={item} boxed={unread || !!item.service} />
        </span>
        <span className="inbox-row-content">
          <span className="inbox-row-heading">
            {compact ? (
              title
            ) : (
              <strong className="inbox-row-key">{item.service ? meta : eventAgent(item)}</strong>
            )}
            <time dateTime={item.createdAt}>{relativeTime(item.createdAt, now)}</time>
            {unread && <i className="inbox-new-dot" aria-label={msg("Unread")} />}
          </span>
          {!compact && title}
          {parts ? (
            <>
              <Transition item={item} />
              <span className="inbox-row-context">
                {[item.actor, wide ? eventSummary(item) : area].filter(Boolean).join(" · ")}
              </span>
            </>
          ) : (
            <>
              <span className="inbox-row-subline">
                <Glyph aria-hidden="true" />
                <span className="inbox-event-kind">{eventSummary(item)}</span>
                {(compact || item.actor) && (
                  <span className="inbox-event-place">{compact ? place : item.actor}</span>
                )}
              </span>
              {item.body && item.kind !== "completed" && item.kind !== "failed" && (
                <span className="inbox-row-body">{item.body}</span>
              )}
              {!compact && (!wide || !item.service) && place && <span className="inbox-row-context">{place}</span>}
            </>
          )}
          {groupCount > 1 && (
            <button
              type="button"
              className="inbox-group-toggle"
              aria-expanded={expanded}
              aria-label={msg(expanded ? "Collapse repeated events" : "Show repeated events")}
              onClick={(event) => {
                event.stopPropagation();
                onFold(item.id);
              }}
            >
              {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}×{groupCount}
            </button>
          )}
          {needsYou && !wide && (
            <span className="inbox-row-approval">
              <ApprovalButtons
                id={item.id.slice(9)}
                question={item.kind === "question"}
                open={() => onOpen(item)}
              />
            </span>
          )}
        </span>
      </div>
      {!needsYou && (
        <span
          data-inbox-pick=""
          className={"inbox-row-pick" + (picking || picked ? " inbox-row-pick-visible" : "")}
        >
          <Checkbox
            checked={picked}
            aria-label={msg("Select ") + item.title}
            onClick={(event) => {
              event.stopPropagation();
              onTogglePick(item.id, event.shiftKey);
            }}
          />
        </span>
      )}
      {!needsYou && (
        <span className="inbox-row-actions">
          <button
            type="button"
            aria-label={msg(item.readAt ? "Mark as unread" : "Mark as read")}
            onClick={(event) => {
              event.stopPropagation();
              onToggleRead(item);
            }}
          >
            {item.readAt ? <MailOpen aria-hidden="true" /> : <Check aria-hidden="true" />}
          </button>
          <button
            type="button"
            aria-label={msg("Clear")}
            onClick={(event) => {
              event.stopPropagation();
              onClear(item.id);
            }}
          >
            <X aria-hidden="true" />
          </button>
        </span>
      )}
    </div>
  );
});
