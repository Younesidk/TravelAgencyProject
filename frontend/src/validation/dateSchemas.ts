// Client-side mirror of backend/internal/validators/date_validator.go.
//
// Each rule below has the same number, limit and message code as in the Go
// file (for example "checkin.past"), so a rule broken in the browser and the
// same rule broken on the server are shown with the same translated sentence
// (see i18n/en.ts, fr.ts, ar.ts, keys "msg.*"). These schemas give instant
// feedback; the backend re-checks everything and remains the authority
// (HTTP 400 with per-field messages).
//
//  1. Dates are strict YYYY-MM-DD and must exist in the calendar.
//  2. check_in_date cannot be in the past.
//  3. check_out_date must be strictly after check_in_date (at least 1 night).
//  4. A stay cannot exceed MAX_STAY_NIGHTS nights.
//  5. check_in_date cannot be more than MAX_ADVANCE_YEARS years ahead.
//  6. An activity's scheduled_date must be inside [check_in, check_out],
//     both included; scheduled_time, when given, is strict HH:MM (24 h).
//  7. A flight departure cannot be in the past; a return cannot precede it.
//  8. Attached to a stay: the outbound flight cannot depart after check-in,
//     the return flight cannot depart before check-out.

import { z } from "zod";
import { msg } from "../i18n/core";
import type { Msg } from "../i18n/core";

export const MAX_STAY_NIGHTS = 90;
export const MAX_ADVANCE_YEARS = 2;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** One translatable message per rejected field. */
export type FieldErrors = Record<string, Msg>;

/**
 * Parses a strict YYYY-MM-DD date into a UTC-midnight timestamp.
 * Returns null for malformed strings and for dates that do not exist
 * (2026-02-30, 2026-04-31...). Working in UTC keeps the comparisons free of
 * time-zone and daylight-saving effects.
 */
export function parseDate(value: string): number | null {
  if (!DATE_PATTERN.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const timestamp = Date.UTC(year, month - 1, day);
  const check = new Date(timestamp);
  const exists =
    check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
  return exists ? timestamp : null;
}

export function formatDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/** Today's date in the browser's time zone, as YYYY-MM-DD. */
export function todayISO(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function addDays(date: string, days: number): string {
  const timestamp = parseDate(date);
  return timestamp === null ? date : formatDate(timestamp + days * DAY_MS);
}

/** Number of nights between two valid dates, or null if either is invalid. */
export function nightsBetween(checkIn: string, checkOut: string): number | null {
  const start = parseDate(checkIn);
  const end = parseDate(checkOut);
  if (start === null || end === null) return null;
  return Math.round((end - start) / DAY_MS);
}

function addYears(timestamp: number, years: number): number {
  const d = new Date(timestamp);
  return Date.UTC(d.getUTCFullYear() + years, d.getUTCMonth(), d.getUTCDate());
}

// ---------------------------------------------------------------------------
// Selectable ranges for the date pickers. They come from the same rules, so
// the calendar greys out exactly the days the validators would reject.
// ---------------------------------------------------------------------------

export interface DateRange {
  min?: string;
  max?: string;
}

/** Rules 2 and 5: check-in from today to today + MAX_ADVANCE_YEARS. */
export function checkInRange(today: string = todayISO()): DateRange {
  const now = parseDate(today);
  return now === null ? {} : { min: today, max: formatDate(addYears(now, MAX_ADVANCE_YEARS)) };
}

/** Rules 3 and 4: check-out from check-in + 1 night to check-in + MAX_STAY_NIGHTS. */
export function checkOutRange(checkIn: string): DateRange {
  if (parseDate(checkIn) === null) return {};
  return { min: addDays(checkIn, 1), max: addDays(checkIn, MAX_STAY_NIGHTS) };
}

/** Rule 6: an activity day inside the stay, both ends included. */
export function activityRange(checkIn: string, checkOut: string): DateRange {
  return {
    min: parseDate(checkIn) === null ? undefined : checkIn,
    max: parseDate(checkOut) === null ? undefined : checkOut,
  };
}

/**
 * Rules 7 and 8: departure not in the past and, when attached to a stay, not
 * after check-in; return not before departure and not before check-out.
 */
export function flightRanges(departure: string, checkIn?: string, checkOut?: string, today: string = todayISO()) {
  const stayIn = checkIn && parseDate(checkIn) !== null ? checkIn : undefined;
  const stayOut = checkOut && parseDate(checkOut) !== null ? checkOut : undefined;
  const dep = parseDate(departure) !== null ? departure : undefined;
  const returnMin = [dep, stayOut, today].filter((d): d is string => d !== undefined).sort().pop();
  return {
    departure: { min: today, max: stayIn } as DateRange,
    return: { min: returnMin } as DateRange,
  };
}

/** Rule 1: the reason a date string is rejected, or null if it is valid. */
function dateError(value: string): Msg | null {
  if (value === "") return msg("date.required", "choose a date");
  if (!DATE_PATTERN.test(value)) return msg("date.format", `"${value}" is not in YYYY-MM-DD format`, { value });
  if (parseDate(value) === null) return msg("date.invalid", `"${value}" is not a real calendar date`, { value });
  return null;
}

/** Rule 6 (time part): null when the value is empty or a valid HH:MM. */
export function timeError(value: string): Msg | null {
  if (value === "" || TIME_PATTERN.test(value)) return null;
  return msg("time.invalid", `"${value}" is not a valid time (expected HH:MM, 00:00 to 23:59)`, { value });
}

type Ctx = z.RefinementCtx;

/** Records a rule violation; the message travels in the issue's params. */
function issue(ctx: Ctx, field: string, message: Msg) {
  ctx.addIssue({ code: "custom", path: [field], message: message.text, params: { message } });
}

// ---------------------------------------------------------------------------
// Rules 1 to 5: the stay
// ---------------------------------------------------------------------------

export function staySchema(today: string = todayISO()) {
  return z.object({ check_in_date: z.string(), check_out_date: z.string() }).superRefine((value, ctx) => {
    const { check_in_date: checkIn, check_out_date: checkOut } = value;

    const inError = dateError(checkIn);
    const outError = dateError(checkOut);
    if (inError) issue(ctx, "check_in_date", inError);
    if (outError) issue(ctx, "check_out_date", outError);

    const now = parseDate(today);
    const start = parseDate(checkIn);
    const end = parseDate(checkOut);

    if (start !== null && now !== null) {
      const latest = addYears(now, MAX_ADVANCE_YEARS);
      if (start < now) {
        issue(ctx, "check_in_date", msg("checkin.past", `check-in ${checkIn} is in the past (today is ${today})`, { date: checkIn, today }));
      } else if (start > latest) {
        issue(
          ctx,
          "check_in_date",
          msg("checkin.too_far", `check-in cannot be more than ${MAX_ADVANCE_YEARS} years ahead (latest: ${formatDate(latest)})`, {
            years: MAX_ADVANCE_YEARS,
            latest: formatDate(latest),
          }),
        );
      }
    }

    if (start !== null && end !== null) {
      const nights = Math.round((end - start) / DAY_MS);
      if (nights === 0) {
        issue(ctx, "check_out_date", msg("checkout.same_day", "check-out must be at least 1 night after check-in (same day given)"));
      } else if (nights < 0) {
        issue(
          ctx,
          "check_out_date",
          msg("checkout.before_checkin", `check-out ${checkOut} is before check-in ${checkIn}`, {
            check_out: checkOut,
            check_in: checkIn,
          }),
        );
      } else if (nights > MAX_STAY_NIGHTS) {
        issue(
          ctx,
          "check_out_date",
          msg("checkout.too_long", `stay of ${nights} nights exceeds the maximum of ${MAX_STAY_NIGHTS} nights`, {
            nights,
            max: MAX_STAY_NIGHTS,
          }),
        );
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Rule 6: an activity scheduled inside a stay
// ---------------------------------------------------------------------------

export function activityScheduleSchema(checkIn: string, checkOut: string) {
  return z.object({ scheduled_date: z.string(), scheduled_time: z.string() }).superRefine((value, ctx) => {
    const error = dateError(value.scheduled_date);
    if (error) {
      issue(ctx, "scheduled_date", error);
    } else {
      const day = parseDate(value.scheduled_date);
      const start = parseDate(checkIn);
      const end = parseDate(checkOut);
      if (day !== null && start !== null && end !== null && (day < start || day > end)) {
        issue(
          ctx,
          "scheduled_date",
          msg(
            "activity.outside_stay",
            `activity date ${value.scheduled_date} is outside the stay (${checkIn} to ${checkOut}, both included)`,
            { date: value.scheduled_date, from: checkIn, to: checkOut },
          ),
        );
      }
    }

    const clockError = timeError(value.scheduled_time);
    if (clockError) issue(ctx, "scheduled_time", clockError);
  });
}

// ---------------------------------------------------------------------------
// Rules 7 and 8: flight dates, alone or attached to a stay
// ---------------------------------------------------------------------------

interface FlightSchemaOptions {
  today?: string;
  /** When both are valid dates, rule 8 is applied as well. */
  checkIn?: string;
  checkOut?: string;
  /** Flight search requires a departure date; a booking does not. */
  departureRequired?: boolean;
}

export function flightDatesSchema(options: FlightSchemaOptions = {}) {
  const today = options.today ?? todayISO();

  return z
    .object({ flight_departure_date: z.string(), flight_return_date: z.string() })
    .superRefine((value, ctx) => {
      const { flight_departure_date: departure, flight_return_date: back } = value;
      const now = parseDate(today);
      let dep: number | null = null;
      let ret: number | null = null;

      if (departure === "") {
        if (options.departureRequired) {
          issue(ctx, "flight_departure_date", msg("flight.departure_required", "departure date is required (YYYY-MM-DD)"));
        }
      } else {
        const error = dateError(departure);
        const parsed = parseDate(departure);
        if (error) {
          issue(ctx, "flight_departure_date", error);
        } else if (parsed !== null && now !== null && parsed < now) {
          issue(ctx, "flight_departure_date", msg("flight.departure_past", `flight departure ${departure} is in the past`, { date: departure }));
        } else {
          dep = parsed;
        }
      }

      if (back !== "") {
        const error = dateError(back);
        const parsed = parseDate(back);
        if (error) {
          issue(ctx, "flight_return_date", error);
        } else if (departure === "") {
          issue(ctx, "flight_return_date", msg("flight.return_needs_departure", "a return date needs a departure date"));
        } else if (dep !== null && parsed !== null && parsed < dep) {
          issue(
            ctx,
            "flight_return_date",
            msg("flight.return_before_departure", `return flight ${back} is before the departure ${departure}`, {
              return: back,
              departure,
            }),
          );
        } else {
          ret = parsed;
        }
      }

      // Rule 8 needs a valid stay to compare with.
      const start = options.checkIn ? parseDate(options.checkIn) : null;
      const end = options.checkOut ? parseDate(options.checkOut) : null;
      if (start === null || end === null || end <= start) return;

      if (dep !== null && dep > start) {
        issue(
          ctx,
          "flight_departure_date",
          msg("flight.departs_after_checkin", `outbound flight ${departure} departs after the hotel check-in ${options.checkIn}`, {
            departure,
            check_in: options.checkIn ?? "",
          }),
        );
      }
      if (ret !== null && ret < end) {
        issue(
          ctx,
          "flight_return_date",
          msg("flight.returns_before_checkout", `return flight ${back} departs before the hotel check-out ${options.checkOut}`, {
            return: back,
            check_out: options.checkOut ?? "",
          }),
        );
      }
    });
}

// ---------------------------------------------------------------------------
// Running a schema
// ---------------------------------------------------------------------------

/**
 * Validates data and returns one message per field (the first one, like the
 * backend). An empty object means the data is valid.
 */
export function fieldErrors(schema: z.ZodType, data: unknown): FieldErrors {
  const result = schema.safeParse(data);
  if (result.success) return {};
  const errors: FieldErrors = {};
  for (const item of result.error.issues) {
    const field = item.path.join(".");
    if (field in errors) continue;
    const carried = (item as { params?: { message?: Msg } }).params?.message;
    errors[field] = carried ?? msg("error", item.message, { error: item.message });
  }
  return errors;
}
