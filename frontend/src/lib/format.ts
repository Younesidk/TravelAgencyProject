// Display helpers shared by the pages. Every one of them formats for the
// current language (en-GB, fr-FR or ar-DZ), so dates, money and distances
// follow the language switcher.

import { getLocale } from "../i18n/core";

function dateFormat(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(getLocale(), { timeZone: "UTC", ...options });
}

/** "2026-12-10" -> "Thu 10 Dec 2026" / "jeu. 10 déc. 2026" / "الخميس 10 ديسمبر 2026". */
export function prettyDate(isoDate: string, short = false): string {
  const timestamp = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(timestamp)) return isoDate;
  return dateFormat(
    short
      ? { weekday: "short", day: "numeric", month: "short" }
      : { weekday: "short", day: "numeric", month: "short", year: "numeric" },
  ).format(timestamp);
}

/** A timestamp from the backend -> "29 Nov, 07:47:13" in the browser's time zone. */
export function prettyDateTime(timestamp: string | null): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toLocaleString(getLocale(), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** "December 2026" in the current language. */
export function monthYear(isoDate: string): string {
  const timestamp = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(timestamp)) return isoDate;
  return dateFormat({ month: "long", year: "numeric" }).format(timestamp);
}

/** "July" in the current language. */
export function monthName(isoDate: string): string {
  const timestamp = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(timestamp)) return isoDate;
  return dateFormat({ month: "long" }).format(timestamp);
}

export function money(amount: number): string {
  return new Intl.NumberFormat(getLocale(), { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(
    amount,
  );
}

export function number(value: number, fractionDigits = 0): string {
  return new Intl.NumberFormat(getLocale(), { maximumFractionDigits: fractionDigits }).format(value);
}

/** 640 -> "640 m", 1520 -> "1.5 km" (units written by Intl in each language). */
export function distance(meters: number | null): string | null {
  if (meters === null) return null;
  if (meters < 1000) {
    return new Intl.NumberFormat(getLocale(), { style: "unit", unit: "meter", maximumFractionDigits: 0 }).format(meters);
  }
  return new Intl.NumberFormat(getLocale(), { style: "unit", unit: "kilometer", maximumFractionDigits: 1 }).format(
    meters / 1000,
  );
}

/** 3900 s -> "1 h 05 min" (units written by Intl in each language). */
export function duration(seconds: number | null): string | null {
  if (seconds === null) return null;
  const minutes = Math.round(seconds / 60);
  const unit = (value: number, name: "hour" | "minute") =>
    new Intl.NumberFormat(getLocale(), { style: "unit", unit: name, unitDisplay: "short" }).format(value);
  if (minutes < 60) return unit(minutes, "minute");
  return `${unit(Math.floor(minutes / 60), "hour")} ${unit(minutes % 60, "minute")}`;
}

export function temperature(value: number | null): string {
  return value === null ? "–" : `${number(value)}°`;
}

/** "2026-11-29T06:25:00+00:00" -> "06:25"; other strings are returned as is. */
export function clock(timestamp: string): string {
  return timestamp.length >= 16 && timestamp[10] === "T" ? timestamp.slice(11, 16) : timestamp;
}

/** 12 -> "TA-0012": the reference a customer is given for a booking. */
export function bookingRef(id: number): string {
  return `TA-${String(id).padStart(4, "0")}`;
}

/** 850 -> "850 ms", 16582 -> "16.6 s" (units written by Intl in each language). */
export function elapsed(milliseconds: number): string {
  const format = (value: number, unit: "millisecond" | "second", digits: number) =>
    new Intl.NumberFormat(getLocale(), { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: digits }).format(
      value,
    );
  return milliseconds < 1000 ? format(milliseconds, "millisecond", 0) : format(milliseconds / 1000, "second", 1);
}
