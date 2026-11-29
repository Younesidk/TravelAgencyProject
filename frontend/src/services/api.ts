// API service layer: the only file that talks to the Go backend.
// Every function maps to one REST endpoint declared in
// backend/internal/handlers/router.go.

import type {
  Activity,
  ActivityScheduleInput,
  ApiCallLog,
  ApiCatalogEntry,
  Booking,
  BookingInput,
  BookingUpdateInput,
  Destination,
  EnrichResult,
  FlightSearchResult,
  FlightStatusResult,
  Hotel,
  HotelInput,
  ExchangeRate,
  RouteMode,
  RouteResult,
  SearchParams,
  TripResult,
  VeilleReport,
} from "../types";
import { msg } from "../i18n/core";
import type { Msg } from "../i18n/core";

const BASE_URL = import.meta.env.VITE_API_URL ?? "/api";

/**
 * Error thrown for every non-2xx answer.
 *   - detail: what went wrong, as a translatable message (code + params);
 *   - fields: the per-field validation messages of an HTTP 400, by JSON field name.
 * Components show them with tm() from useI18n(), in the user's language.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: Msg;
  readonly fields: Record<string, Msg>;

  constructor(status: number, code: string, detail: Msg, fields: Record<string, Msg> = {}) {
    super(detail.text);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.fields = fields;
  }

  /** The key is missing in backend/.env (HTTP 503). */
  get isMissingKey(): boolean {
    return this.code === "missing_api_key";
  }
}

const UNREACHABLE = msg(
  "network.unreachable",
  "The backend is not reachable. Start it with `go run .` in the backend folder.",
);

/** The message to show for any thrown value: the first field error, else the general one. */
export function errorMessage(error: unknown): Msg {
  if (error instanceof ApiError) {
    const first = Object.values(error.fields)[0];
    return first ?? error.detail;
  }
  const text = error instanceof Error ? error.message : "Unexpected error";
  return msg("error", text, { error: text });
}

/** Field errors of a thrown value, or an empty object. */
export function errorFields(error: unknown): Record<string, Msg> {
  return error instanceof ApiError ? error.fields : {};
}

interface ErrorBody {
  error?: string;
  message?: string;
  detail?: Msg;
  fields?: Record<string, string>;
  codes?: Record<string, Msg>;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(BASE_URL + path, {
      ...init,
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    });
  } catch {
    throw new ApiError(0, "network_error", UNREACHABLE);
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const body = (payload ?? {}) as ErrorBody;
    // No JSON at all from a 5xx means the proxy could not reach the Go server.
    const detail =
      body.detail ??
      (body.message
        ? msg("error", body.message, { error: body.message })
        : response.status >= 500
          ? UNREACHABLE
          : msg("http.failed", `Request failed (HTTP ${response.status})`, { status: response.status }));
    // Prefer the translatable "codes"; fall back to the plain English "fields".
    const fields: Record<string, Msg> = { ...(body.codes ?? {}) };
    for (const [field, message] of Object.entries(body.fields ?? {})) {
      if (!(field in fields)) fields[field] = msg("error", message, { error: message });
    }
    throw new ApiError(response.status, body.error ?? "error", detail, fields);
  }
  return payload as T;
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "" && value !== false) search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const api = {
  // --- Trip Explorer -------------------------------------------------------
  searchTrip: (params: SearchParams) => request<TripResult>(`/trips/search${query({ ...params })}`),

  routes: (hotelId: number, activityIds: number[], mode: RouteMode) =>
    request<RouteResult>("/routes", json("POST", { hotel_id: hotelId, activity_ids: activityIds, mode })),

  destinations: () => request<Destination[]>("/destinations"),

  activities: (destinationId: number) => request<Activity[]>(`/activities${query({ destination_id: destinationId })}`),

  // --- Hotels Database Manager --------------------------------------------
  hotels: {
    list: (filter: { destination_id?: number; source_api?: string; q?: string } = {}) =>
      request<Hotel[]>(`/hotels${query(filter)}`),
    create: (input: HotelInput) => request<Hotel>("/hotels", json("POST", input)),
    update: (id: number, input: HotelInput) => request<Hotel>(`/hotels/${id}`, json("PUT", input)),
    remove: (id: number) => request<void>(`/hotels/${id}`, { method: "DELETE" }),
    enrich: (id: number, force = false) =>
      request<EnrichResult>(`/hotels/${id}/enrich${query({ force })}`, { method: "POST" }),
  },

  // --- My Bookings ---------------------------------------------------------
  bookings: {
    list: () => request<Booking[]>("/bookings"),
    create: (input: BookingInput) => request<Booking>("/bookings", json("POST", input)),
    update: (id: number, input: BookingUpdateInput) => request<Booking>(`/bookings/${id}`, json("PUT", input)),
    cancel: (id: number) => request<Booking>(`/bookings/${id}/cancel`, { method: "POST" }),
    remove: (id: number) => request<void>(`/bookings/${id}`, { method: "DELETE" }),
    addActivity: (id: number, input: ActivityScheduleInput) =>
      request<Booking>(`/bookings/${id}/activities`, json("POST", input)),
    removeActivity: (id: number, bookingActivityId: number) =>
      request<Booking>(`/bookings/${id}/activities/${bookingActivityId}`, { method: "DELETE" }),
  },

  // --- Flights -------------------------------------------------------------
  flights: {
    statusByNumber: (flightNumber: string) =>
      request<FlightStatusResult>(`/flights/status${query({ flight_number: flightNumber })}`),
    statusByAirport: (airport: string, direction: "departure" | "arrival") =>
      request<FlightStatusResult>(`/flights/status${query({ airport, direction })}`),
    search: (origin: string, destination: string, departureDate: string, returnDate: string) =>
      request<FlightSearchResult>(
        `/flights/search${query({ origin, destination, departure_date: departureDate, return_date: returnDate })}`,
      ),
  },

  // --- Strategic watch (Veille tab) and the EUR/DZD rate --------------------
  veille: {
    report: () => request<VeilleReport>("/veille"),
    /** Runs the watch now (10 to 30 s), then answers with the new report. */
    refresh: () => request<VeilleReport>("/veille/refresh", { method: "POST" }),
    /** Address of the CSV export, used as a download link. */
    exportUrl: `${BASE_URL}/veille/export.csv`,
  },
  rate: () => request<{ rate: ExchangeRate | null }>("/rates/eur-dzd"),

  // --- API Inspector -------------------------------------------------------
  logs: {
    list: (limit = 150) => request<ApiCallLog[]>(`/logs${query({ limit })}`),
    clear: () => request<void>("/logs", { method: "DELETE" }),
  },
  catalog: () => request<ApiCatalogEntry[]>("/meta/apis"),
};
