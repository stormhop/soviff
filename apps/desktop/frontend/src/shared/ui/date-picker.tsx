import { useContext, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { EnglishUI, useTranslate } from "../i18n/use-translate";
import { useLanguage } from "../i18n/language";
import { addDays, addMonths, isoDate, monthDays, parseClock, shiftClock, validDate, weekStart } from "../lib/calendar";
import { cn } from "../lib/utils";
import { Button } from "./button";
import { FieldTrigger } from "./field";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

const defaultTime = "09:00";

function useDateLocale() {
  const language = useLanguage();
  return useContext(EnglishUI) || language === "en" ? "en-GB" : "ru-RU";
}

export function DatePicker({
  value,
  onChange,
  time = false,
  min,
  clearable = true,
  disabled,
  className,
  "aria-label": label,
  "aria-invalid": invalid,
}: {
  value: string;
  onChange: (value: string) => void;
  time?: boolean;
  min?: string;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  "aria-label": string;
  "aria-invalid"?: boolean;
}) {
  const { msg } = useTranslate();
  const locale = useDateLocale();
  const [open, show] = useState(false);
  const day = validDate(value.slice(0, 10)) ? value.slice(0, 10) : "";
  const clock = parseClock(value.slice(11, 16)) ?? "";
  const text = day
    ? new Date(day + "T" + (time ? clock || defaultTime : "12:00")).toLocaleString(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
        ...(time && { hour: "2-digit", minute: "2-digit" }),
      })
    : "";
  return (
    <div className={cn("relative min-w-0", className)}>
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger asChild>
          <FieldTrigger
            disabled={disabled}
            aria-invalid={invalid}
            aria-label={text ? label + ": " + text : label}
            placeholder={!text}
            icon={<CalendarDays />}
            className={cn(clearable && text && "[&>span:first-child]:pr-6")}
          >
            {text || (time ? msg("Choose a date and time") : msg("Choose a date"))}
          </FieldTrigger>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-64 p-2.5"
          aria-label={label}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.target as HTMLElement).querySelector<HTMLElement>('[role="gridcell"] [tabindex="0"]')?.focus({ preventScroll: true });
          }}
        >
          <Calendar
            day={day}
            min={min}
            locale={locale}
            pick={(next) => {
              onChange(time ? next + "T" + (clock || defaultTime) : next);
              if (!time) show(false);
            }}
          />
          {time && (
            <TimeField
              key={day ? "set" : "unset"}
              value={clock || defaultTime}
              disabled={!day}
              onChange={(next) => onChange(day + "T" + next)}
              onDone={() => show(false)}
            />
          )}
        </PopoverContent>
      </Popover>
      {clearable && text && !disabled && (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          className="absolute top-1/2 right-8 -translate-y-1/2"
          aria-label={msg("Clear") + ": " + label}
          onClick={() => onChange("")}
        >
          <X />
        </Button>
      )}
    </div>
  );
}

function Calendar({ day, min, locale, pick }: { day: string; min?: string; locale: string; pick: (day: string) => void }) {
  const { msg } = useTranslate();
  const title = useId();
  const grid = useRef<HTMLDivElement>(null);
  const today = isoDate(new Date());
  const allowed = (date: string) => !min || date >= min;
  const [cursor, move] = useState(day || (allowed(today) ? today : min!));
  const wantsFocus = useRef(false);
  useEffect(() => {
    if (!wantsFocus.current) return;
    wantsFocus.current = false;
    grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }, [cursor]);
  const go = (next: string, focus = false) => {
    wantsFocus.current = focus;
    move(allowed(next) ? next : min!);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const start = weekStart(cursor);
    const steps: Record<string, () => string> = {
      ArrowLeft: () => addDays(cursor, -1),
      ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7),
      ArrowDown: () => addDays(cursor, 7),
      Home: () => start,
      End: () => addDays(start, 6),
      PageUp: () => addMonths(cursor, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(cursor, event.shiftKey ? 12 : 1),
    };
    const next = steps[event.key]?.();
    if (!next) return;
    event.preventDefault();
    go(next, true);
  };
  const days = monthDays(cursor);
  const format = (date: string, options: Intl.DateTimeFormatOptions) => new Date(date + "T12:00").toLocaleDateString(locale, options);
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-1">
        <span id={title} aria-live="polite" className="min-w-0 flex-1 truncate pl-1.5 text-ui font-medium first-letter:uppercase">
          {format(cursor, { month: "long", year: "numeric" })}
        </span>
        <Button type="button" size="xs" variant="ghost-muted" disabled={!allowed(today)} onClick={() => go(today, true)}>
          {msg("Today")}
        </Button>
        <Button type="button" size="icon-xs" variant="ghost-muted" aria-label={msg("Previous month")} onClick={() => go(addMonths(cursor, -1))}>
          <ChevronLeft />
        </Button>
        <Button type="button" size="icon-xs" variant="ghost-muted" aria-label={msg("Next month")} onClick={() => go(addMonths(cursor, 1))}>
          <ChevronRight />
        </Button>
      </div>
      <div ref={grid} role="grid" aria-labelledby={title} onKeyDown={onKeyDown}>
        <div role="row" className="grid grid-cols-7">
          {days.slice(0, 7).map((date) => (
            <span
              key={date}
              role="columnheader"
              aria-label={format(date, { weekday: "long" })}
              className="grid h-6 place-items-center text-2xs text-muted-foreground"
            >
              {format(date, { weekday: "short" }).slice(0, 2)}
            </span>
          ))}
        </div>
        {Array.from({ length: 6 }, (_, week) => (
          <div key={week} role="row" className="grid grid-cols-7">
            {days.slice(week * 7, week * 7 + 7).map((date) => (
              <div key={date} role="gridcell" aria-selected={date === day}>
                <button
                  type="button"
                  tabIndex={date === cursor ? 0 : -1}
                  disabled={!allowed(date)}
                  aria-label={format(date, { day: "numeric", month: "long", year: "numeric" })}
                  aria-current={date === today ? "date" : undefined}
                  onClick={() => {
                    go(date);
                    pick(date);
                  }}
                  className={cn(
                    "grid h-7 w-full place-items-center rounded-md text-xs tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40",
                    date.slice(0, 7) !== cursor.slice(0, 7) && "text-muted-foreground opacity-60",
                    date === today && "font-semibold text-primary",
                    date === day && "bg-primary text-primary-foreground opacity-100 hover:bg-primary/90",
                  )}
                >
                  {Number(date.slice(8))}
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function TimeField({ value, disabled, onChange, onDone }: { value: string; disabled: boolean; onChange: (value: string) => void; onDone: () => void }) {
  const { msg } = useTranslate();
  const [draft, type] = useState<string>();
  const typed = draft === undefined ? value : parseClock(draft);
  return (
    <label className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2.5 pl-1.5 text-xs">
      {msg("Time")}
      <Input
        density="compact"
        className="w-20 text-center tabular-nums"
        inputMode="numeric"
        placeholder="09:00"
        disabled={disabled}
        aria-invalid={typed === null}
        value={draft ?? value}
        onFocus={(event) => event.target.select()}
        onBlur={() => type(undefined)}
        onChange={(event) => {
          type(event.target.value);
          const next = event.target.value.length > 3 ? parseClock(event.target.value) : null;
          if (next) onChange(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            type(undefined);
            onChange(shiftClock(typed ?? value, event.key === "ArrowUp" ? 15 : -15));
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (!typed) return;
            onChange(typed);
            onDone();
          }
        }}
      />
    </label>
  );
}
