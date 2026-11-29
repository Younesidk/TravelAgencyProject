// Calendar date picker used for every date of the application.
//
// The value is always a real "YYYY-MM-DD" date or "" (nothing chosen): there is
// no text to type, so a malformed or impossible date cannot be entered.
//
// Validation stays on both sides:
//   - min/max (computed from the rules in validation/dateSchemas.ts) disable
//     the days the rules forbid, and the Zod schemas check the chosen value
//     and show the field message;
//   - the Go backend (internal/validators/date_validator.go) checks everything
//     again and answers HTTP 400 with per-field messages.
// When "Browser validation" is switched off in the header, min/max are not
// applied: any day can be chosen, so the backend's own 400 answers can be shown.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useApp } from "../state/AppContext";
import { useI18n } from "../i18n";
import type { Msg } from "../i18n";
import { formatDate, parseDate, todayISO } from "../validation/dateSchemas";
import { Field, invalidClass } from "./ui";

const DAY_MS = 24 * 60 * 60 * 1000;
const POPOVER_WIDTH = 296;

// Formats follow the language (en-GB, fr-FR, ar-DZ); see i18n/core.ts.
const formatter = (locale: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options });

interface DateFieldProps {
  label: string;
  /** "YYYY-MM-DD", or "" when nothing is chosen. */
  value: string;
  onChange: (value: string) => void;
  error?: Msg | string;
  hint?: string;
  /** First and last selectable days ("YYYY-MM-DD"). */
  min?: string;
  max?: string;
  /** Shows a "Clear" action, for optional dates. */
  clearable?: boolean;
  /** Days tinted in the calendar, for example the stay when picking check-out. */
  highlight?: { from: string; to: string };
  className?: string;
}

export function DateField({
  label,
  value,
  onChange,
  error,
  hint,
  min,
  max,
  clearable = false,
  highlight,
  className,
}: DateFieldProps) {
  const { clientValidation } = useApp();
  const { t, info } = useI18n();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const selected = parseDate(value);
  const bounds = {
    min: clientValidation && min ? parseDate(min) : null,
    max: clientValidation && max ? parseDate(max) : null,
  };

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  return (
    <Field label={label} error={error} hint={hint} className={className}>
      {({ id, describedBy, invalid }) => (
        <>
          <button
            ref={triggerRef}
            id={id}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            onClick={() => setOpen((current) => !current)}
            className={`flex h-10 w-full items-center gap-2 rounded-md border border-line-strong bg-white px-3 text-start text-sm text-ink hover:border-brand/60 focus:border-brand focus:ring-2 focus:ring-brand/20 focus:outline-none ${
              invalid ? invalidClass : ""
            } ${open ? "border-brand ring-2 ring-brand/20" : ""}`}
          >
            <CalendarDays className="size-4 shrink-0 text-brand" aria-hidden />
            <span className={`truncate ${selected === null ? "text-muted/80" : ""}`}>
              {selected === null
                ? t("date.choose")
                : formatter(info.locale, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(selected)}
            </span>
          </button>
          {open && (
            <CalendarPopover
              anchor={triggerRef}
              label={label}
              selected={selected}
              bounds={bounds}
              highlight={highlight}
              clearable={clearable && value !== ""}
              onSelect={(day) => {
                onChange(formatDate(day));
                close(true);
              }}
              onClear={() => {
                onChange("");
                close(true);
              }}
              onClose={close}
            />
          )}
        </>
      )}
    </Field>
  );
}

// ---------------------------------------------------------------------------
// Popover
// ---------------------------------------------------------------------------

interface CalendarPopoverProps {
  anchor: React.RefObject<HTMLButtonElement | null>;
  label: string;
  selected: number | null;
  bounds: { min: number | null; max: number | null };
  highlight?: { from: string; to: string };
  clearable: boolean;
  onSelect: (day: number) => void;
  onClear: () => void;
  onClose: (refocus: boolean) => void;
}

function startOfMonth(timestamp: number): number {
  const d = new Date(timestamp);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}

function addMonths(timestamp: number, months: number): number {
  const d = new Date(timestamp);
  const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
  // Keep the day of month when it exists in the target month (31 Jan + 1 month -> 28/29 Feb).
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)).getUTCDate();
  return target + (Math.min(d.getUTCDate(), lastDay) - 1) * DAY_MS;
}

function clamp(day: number, bounds: { min: number | null; max: number | null }): number {
  if (bounds.min !== null && day < bounds.min) return bounds.min;
  if (bounds.max !== null && day > bounds.max) return bounds.max;
  return day;
}

function CalendarPopover({
  anchor,
  label,
  selected,
  bounds,
  highlight,
  clearable,
  onSelect,
  onClear,
  onClose,
}: CalendarPopoverProps) {
  const { t, info } = useI18n();
  const rtl = info.dir === "rtl";
  const today = parseDate(todayISO())!;
  /** Position of a day in its week row, 0 = first column (Monday, or Saturday in Arabic). */
  const column = (day: number) => (new Date(day).getUTCDay() - info.weekStart + 7) % 7;
  const isAllowed = (day: number) =>
    (bounds.min === null || day >= bounds.min) && (bounds.max === null || day <= bounds.max);

  // The keyboard-focused day; the visible month follows it.
  const [focused, setFocused] = useState(() => clamp(selected ?? today, bounds));
  const month = startOfMonth(focused);

  const popoverRef = useRef<HTMLDivElement>(null);
  const dayRefs = useRef(new Map<number, HTMLButtonElement>());
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  // Place the popover under the field (or above it when there is no room),
  // in viewport coordinates so no scrolling container can clip it.
  const place = useCallback(() => {
    const trigger = anchor.current;
    const popover = popoverRef.current;
    if (!trigger || !popover) return;
    const rect = trigger.getBoundingClientRect();
    const height = popover.offsetHeight;
    const below = rect.bottom + 6;
    const top = below + height > window.innerHeight - 8 && rect.top - height - 6 > 8 ? rect.top - height - 6 : below;
    // Aligned on the field's start edge: its left side, or its right side in Arabic.
    const start = rtl ? rect.right - POPOVER_WIDTH : rect.left;
    const left = Math.min(Math.max(8, start), window.innerWidth - POPOVER_WIDTH - 8);
    setPosition({ top, left });
  }, [anchor, rtl]);

  useLayoutEffect(() => {
    place();
  }, [place, month]);

  useEffect(() => {
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [place]);

  // Close on a click outside the popover and its field.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target) || anchor.current?.contains(target)) return;
      onClose(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [anchor, onClose]);

  // Move keyboard focus to the focused day whenever it changes.
  useEffect(() => {
    if (position) dayRefs.current.get(focused)?.focus();
  }, [focused, position]);

  const move = (next: number) => setFocused(clamp(next, bounds));

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const keys: Record<string, () => void> = {
      // In right-to-left the calendar is mirrored, so the arrows are too.
      ArrowLeft: () => move(focused + (rtl ? DAY_MS : -DAY_MS)),
      ArrowRight: () => move(focused + (rtl ? -DAY_MS : DAY_MS)),
      ArrowUp: () => move(focused - 7 * DAY_MS),
      ArrowDown: () => move(focused + 7 * DAY_MS),
      PageUp: () => move(addMonths(focused, -1)),
      PageDown: () => move(addMonths(focused, 1)),
      Home: () => move(focused - column(focused) * DAY_MS),
      End: () => move(focused + (6 - column(focused)) * DAY_MS),
      Escape: () => onClose(true),
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    // Escape must close only the calendar, not a dialog the field sits in.
    event.nativeEvent.stopImmediatePropagation();
    event.stopPropagation();
    action();
  };

  // 6 weeks of 7 days, starting on the first day of the week on or before the 1st.
  const gridStart = month - column(month) * DAY_MS;
  const days = Array.from({ length: 42 }, (_, index) => gridStart + index * DAY_MS);
  // Arabic "short" weekday names are the full words (الخميس), too wide for a
  // calendar column: Arabic calendars use the one-letter form instead.
  const weekdayFormat = formatter(info.locale, { weekday: info.code === "ar" ? "narrow" : "short" });
  const weekdays = days.slice(0, 7).map((day) => ({ key: day, short: weekdayFormat.format(day) }));
  const dayLabelFormat = formatter(info.locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const monthIndex = new Date(month).getUTCMonth();

  const highlightFrom = highlight ? parseDate(highlight.from) : null;
  const highlightTo = highlight ? parseDate(highlight.to) : null;

  const previousMonthAllowed = bounds.min === null || month > startOfMonth(bounds.min);
  const nextMonthAllowed = bounds.max === null || month < startOfMonth(bounds.max);

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-modal="false"
      aria-label={`${label}: ${t("date.choose")}`}
      onKeyDown={onKeyDown}
      style={{
        position: "fixed",
        top: position?.top ?? -9999,
        left: position?.left ?? -9999,
        width: POPOVER_WIDTH,
      }}
      className="z-[70] rounded-lg border border-line bg-card p-3 shadow-xl"
    >
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => move(addMonths(focused, -1))}
          disabled={!previousMonthAllowed}
          aria-label={t("date.previousMonth")}
          className="rounded p-1.5 text-muted hover:bg-line/40 hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden />
        </button>
        <p className="font-display text-base font-semibold text-ink" aria-live="polite">
          {formatter(info.locale, { month: "long", year: "numeric" }).format(month)}
        </p>
        <button
          type="button"
          onClick={() => move(addMonths(focused, 1))}
          disabled={!nextMonthAllowed}
          aria-label={t("date.nextMonth")}
          className="rounded p-1.5 text-muted hover:bg-line/40 hover:text-ink disabled:opacity-30 disabled:hover:bg-transparent"
        >
          <ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden />
        </button>
      </div>

      <div role="grid" className="grid grid-cols-7 gap-y-0.5 text-center">
        {weekdays.map((weekday) => (
          <div key={weekday.key} role="columnheader" className="truncate pb-1 text-xs font-medium text-muted">
            {weekday.short}
          </div>
        ))}
        {days.map((day) => {
          const inMonth = new Date(day).getUTCMonth() === monthIndex;
          const allowed = isAllowed(day);
          const isSelected = selected === day;
          const isToday = day === today;
          const isFocused = day === focused;
          const inHighlight =
            highlightFrom !== null && highlightTo !== null && day >= highlightFrom && day <= highlightTo;

          let tone = "text-ink hover:bg-brand-soft";
          if (!inMonth) tone = "text-muted/60 hover:bg-brand-soft";
          if (inHighlight) tone = "bg-brand-soft text-brand-dark hover:bg-brand/20";
          if (!allowed) tone = "text-muted/35 line-through cursor-not-allowed";
          if (isSelected) tone = "bg-brand text-white hover:bg-brand-dark";

          return (
            <button
              key={day}
              ref={(element) => {
                if (element) dayRefs.current.set(day, element);
                else dayRefs.current.delete(day);
              }}
              type="button"
              role="gridcell"
              tabIndex={isFocused ? 0 : -1}
              disabled={!allowed}
              aria-selected={isSelected}
              aria-current={isToday ? "date" : undefined}
              aria-label={allowed ? dayLabelFormat.format(day) : `${dayLabelFormat.format(day)}, ${t("date.notAvailable")}`}
              title={allowed ? undefined : t("date.blockedByRules")}
              onClick={() => onSelect(day)}
              className={`relative mx-auto flex size-9 items-center justify-center rounded-md font-mono text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand ${tone}`}
            >
              {new Date(day).getUTCDate()}
              {isToday && !isSelected && (
                <span className="absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full bg-accent" aria-hidden />
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
        <button
          type="button"
          onClick={() => (isAllowed(today) ? onSelect(today) : move(today))}
          className="rounded px-2 py-1 text-[13px] font-medium text-brand hover:bg-brand-soft"
        >
          {t("date.today")}
        </button>
        <div className="flex gap-1">
          {clearable && (
            <button
              type="button"
              onClick={onClear}
              className="flex items-center gap-1 rounded px-2 py-1 text-[13px] text-muted hover:bg-line/40 hover:text-ink"
            >
              <X className="size-3.5" aria-hidden />
              {t("date.clear")}
            </button>
          )}
          <button
            type="button"
            onClick={() => onClose(true)}
            className="rounded px-2 py-1 text-[13px] text-muted hover:bg-line/40 hover:text-ink"
          >
            {t("common.close")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
