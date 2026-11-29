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
  RouteMode,
  RouteResult,
  SearchParams,
  TripResult,
} from "../types";

const BASE_URL = import.meta.env.VITE_API_URL ?? "/api";

/**
 * Error thrown for every non-2xx answer. `fields` carries the backend's
 * per-field validation messages (HTTP 400), keyed by JSON field name.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }

  /** The key is missing in backend/.env (HTTP 503). */
  get isMissingKey(): boolean {
    return this.code === "missing_api_key";
  }
}

/** Text to show for any thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const details = Object.values(error.fields);
    return details.length > 0 ? details.join(" ") : error.message;
  }
  return error instanceof Error ? error.message : "Unexpected error";
}

/** Field errors of a thrown value, or an empty object. */
export function errorFields(error: unknown): Record<string, string> {
  return error instanceof ApiError ? error.fields : {};
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(BASE_URL + path, {
      ...init,
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    });
  } catch {
    throw new ApiError(0, "network_error", "The backend is not reachable. Start it with `go run .` in the backend folder.");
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
    const body = (payload ?? {}) as { error?: string; message?: string; fields?: Record<string, string> };
    const fallback =
      response.status >= 500 && !body.message
        ? "The backend is not reachable. Start it with `go run .` in the backend folder."
        : `Request failed (HTTP ${response.status})`;
    throw new ApiError(response.status, body.error ?? "error", body.message ?? fallback, body.fields ?? {});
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

  // --- API Inspector -------------------------------------------------------
  logs: {
    list: (limit = 150) => request<ApiCallLog[]>(`/logs${query({ limit })}`),
    clear: () => request<void>("/logs", { method: "DELETE" }),
  },
  catalog: () => request<ApiCatalogEntry[]>("/meta/apis"),
};
