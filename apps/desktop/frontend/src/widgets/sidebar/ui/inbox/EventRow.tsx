import { memo } from "react";
import { Check, ChevronDown, ChevronUp, MailOpen, X } from "lucide-react";
import type { Space } from "../../../../entities/session/model/generated";
import type { Activity } from "../../../../shared/api/activity";
import { spaceName } from "../../../../entities/space/model/spaces";
import { relativeTime } from "../../../../shared/lib/relative-time";
import { Checkbox } from "../../../../shared/ui/checkbox";
import { msg } from "../../../../shared/i18n/use-translate";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../../../shared/ui/tooltip";
import { ApprovalButtons } from "../ApprovalButtons";
import { eventAgent, EventBrand, eventSummary, statusParts } from "./EventParts";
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
  const area = space && spaceName(space);
  const source = item.service || eventAgent(item);
  const key = context || item.item || "";
  const place = item.service
    ? wide
      ? [key, item.actor, area]
      : [key.replace(/^.*\//, "")]
    : wide
      ? [context, area, source]
      : [context || area];
  const details = [[source, item.service ? key : "", area, item.service ? "" : context], [item.actor]]
    .map((line) => line.filter(Boolean).join(" · "))
    .filter(Boolean);
  const tone =
    item.kind.includes("failed") || item.kind === "service.conflict" ? "failed" : needsYou ? "waiting" : undefined;

  return (
    <div
      role="listitem"
      data-activity-inbox-key={item.id}
      className="inbox-row-wrap"
      data-inbox-unread={unread || undefined}
      data-inbox-selected={selected || picked || undefined}
      data-wide={wide || undefined}
      data-tone={tone}
      data-picking={picking || undefined}
    >
      <Tooltip>
        <TooltipTrigger asChild>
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
              <EventBrand item={item} />
            </span>
            <span className="sr-only">{source}</span>
            <span className="inbox-row-content">
              <span className="inbox-row-heading">
                <span className="inbox-row-title">{item.title}</span>
                <time dateTime={item.createdAt}>{relativeTime(item.createdAt, now)}</time>
                {unread && <i className="inbox-new-dot" aria-label={msg("Unread")} />}
              </span>
              <span className="inbox-row-subline">
                <span className="inbox-row-status" data-transition={parts ? "" : undefined}>
                  <span className="inbox-event-kind">{parts ? parts.from + " → " + parts.to : eventSummary(item)}</span>
                  {place.filter(Boolean).map((part) => (
                    <span key={part} className="inbox-event-place">{part}</span>
                  ))}
                </span>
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
                    ×{groupCount}
                    {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                  </button>
                )}
              </span>
              {needsYou && item.body && <span className="inbox-row-body">{item.body}</span>}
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
        </TooltipTrigger>
        {!wide && (
          <TooltipContent side="right" className="wrap-anywhere">
            <strong className="line-clamp-4 font-medium">{item.title}</strong>
            {details.map((line) => <div key={line}>{line}</div>)}
          </TooltipContent>
        )}
      </Tooltip>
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
