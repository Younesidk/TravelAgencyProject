// Small display helpers shared by the pages.

const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const SHORT_DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

/** "2026-12-10" -> "Thu 10 Dec 2026". Invalid input is returned unchanged. */
export function prettyDate(isoDate: string, short = false): string {
  const timestamp = Date.parse(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(timestamp)) return isoDate;
  return (short ? SHORT_DATE_FORMAT : DATE_FORMAT).format(timestamp);
}

/** A timestamp from the backend -> "29 Nov, 07:47:13" in the browser's zone. */
export function prettyDateTime(timestamp: string | null): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function money(amount: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(amount);
}

export function distance(meters: number | null): string {
  if (meters === null) return "n/a";
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

export function duration(seconds: number | null): string {
  if (seconds === null) return "n/a";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

export function temperature(value: number | null): string {
  return value === null ? "n/a" : `${Math.round(value)}°`;
}

/** "2026-11-29T06:25:00+00:00" -> "06:25"; other strings are returned as is. */
export function clock(timestamp: string): string {
  return timestamp.length >= 16 && timestamp[10] === "T" ? timestamp.slice(11, 16) : timestamp;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
