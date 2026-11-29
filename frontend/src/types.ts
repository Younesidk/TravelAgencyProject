// Shapes of the JSON exchanged with the Go backend. Field names are the
// backend's (snake_case), so a payload can be read next to the Go structs.
// User-facing texts arrive as Msg (code + params + English text) and are
// translated with tm() from useI18n().

import type { Msg } from "./i18n/core";


export interface Destination {
  id: number;
  name: string;
  country: string;
  lat: number;
  lon: number;
  timezone: string;
  source_api: string;
  last_synced_at: string | null;
}

export type SourceApi = "overpass" | "geoapify" | "tavily" | "google_news" | "manual";
export type ServedFrom = "sqlite_cache" | "live_api";

export interface Hotel {
  id: number;
  external_id: string;
  source_api: SourceApi;
  destination_id: number;
  destination?: Destination | null;
  name: string;
  address: string;
  lat: number;
  lon: number;
  stars: number;
  price_per_night: number;
  website: string;
  phone: string;
  email: string;
  description: string;
  image_url: string;
  enriched_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface HotelView extends Hotel {
  distance_m: number | null;
  served_from: ServedFrom;
}

export type ActivityCategory = "attraction" | "museum" | "restaurant" | "park";

export interface Activity {
  id: number;
  external_id: string;
  source_api: SourceApi;
  destination_id: number;
  name: string;
  category: ActivityCategory | "event";
  address: string;
  lat: number;
  lon: number;
  website: string;
  opening_hours: string;
  description: string;
  event_date: string;
}

export interface ActivityView extends Activity {
  distance_m: number | null;
  served_from: ServedFrom;
}

export interface LocalTime {
  timezone: string;
  local_time: string;
  utc_offset_seconds: number;
  utc_offset: string;
  day_of_week: string;
  dst_active: boolean;
  source: string;
}

export interface DailyWeather {
  date: string;
  weather_code: number;
  summary: string;
  temp_max: number | null;
  temp_min: number | null;
  precip_sum_mm: number | null;
  precip_prob_max: number | null;
}

export interface HourlyWeather {
  time: string;
  temp: number | null;
  precip_prob: number | null;
  weather_code: number;
  summary: string;
}

export interface SeasonalAverage {
  reference_start: string;
  reference_end: string;
  days_sampled: number;
  avg_temp_max: number;
  avg_temp_min: number;
  total_precip_mm: number;
  rainy_days: number;
}

export interface WeatherReport {
  mode: "forecast" | "historical_average";
  label: string;
  notice: string;
  timezone: string;
  daily: DailyWeather[];
  hourly: HourlyWeather[];
  average: SeasonalAverage | null;
}

export interface TripResult {
  destination: Destination;
  local_time: LocalTime | null;
  weather: WeatherReport | null;
  hotels: HotelView[];
  activities: ActivityView[];
  events: ActivityView[];
  cache: { destination: boolean; hotels: boolean; activities: boolean; events: boolean };
  notices: Msg[];
}

export interface SearchParams {
  destination: string;
  check_in_date: string;
  check_out_date: string;
  radius: number;
  category: ActivityCategory;
  min_stars: number;
  refresh: boolean;
}

export type RouteMode = "drive" | "transit" | "walk" | "bicycle";

export interface RouteLeg {
  activity_id: number;
  activity_name: string;
  mode: RouteMode;
  distance_m: number | null;
  duration_s: number | null;
  source: "geoapify" | "straight_line" | "";
  approximated: boolean;
  error: Msg | null;
}

export interface RouteResult {
  hotel: Hotel;
  mode: RouteMode;
  legs: RouteLeg[];
  notice: Msg | null;
}

export interface EnrichResult {
  hotel: Hotel;
  cached: boolean;
  steps: Msg[];
  notice: Msg | null;
}

export interface BookingActivity {
  id: number;
  booking_id: number;
  activity_id: number;
  activity?: Activity | null;
  scheduled_date: string;
  scheduled_time: string;
  notes: string;
}

export interface FlightFields {
  flight_number: string;
  return_flight_number: string;
  flight_origin: string;
  flight_destination: string;
  flight_departure_date: string;
  flight_return_date: string;
}

export interface Booking extends FlightFields {
  id: number;
  customer_name: string;
  customer_email: string;
  destination_id: number;
  destination?: Destination | null;
  hotel_id: number;
  hotel?: Hotel | null;
  check_in_date: string;
  check_out_date: string;
  guests: number;
  total_price: number;
  status: "confirmed" | "cancelled";
  activities: BookingActivity[];
  created_at: string;
}

export interface ActivityScheduleInput {
  activity_id: number;
  scheduled_date: string;
  scheduled_time: string;
  notes: string;
}

export interface BookingInput extends FlightFields {
  customer_name: string;
  customer_email: string;
  hotel_id: number;
  check_in_date: string;
  check_out_date: string;
  guests: number;
  activities: ActivityScheduleInput[];
}

export type BookingUpdateInput = Partial<
  Pick<Booking, "customer_name" | "customer_email" | "check_in_date" | "check_out_date" | "guests"> & FlightFields
>;

export interface HotelInput {
  name?: string;
  destination_id?: number;
  address?: string;
  lat?: number;
  lon?: number;
  stars?: number;
  price_per_night?: number;
  website?: string;
  phone?: string;
  email?: string;
  description?: string;
  image_url?: string;
}

export interface FlightEndpoint {
  airport: string;
  iata: string;
  terminal: string;
  gate: string;
  scheduled: string;
  estimated: string;
  actual: string;
  delay_min: number | null;
}

export interface LivePosition {
  lat: number;
  lon: number;
  altitude_m: number;
  speed_kmh: number;
  heading: number;
  on_ground: boolean;
  origin_country: string;
  updated_at: string;
}

export interface FlightInfo {
  flight_number: string;
  callsign: string;
  airline: string;
  status: string;
  flight_date: string;
  departure: FlightEndpoint;
  arrival: FlightEndpoint;
  live: LivePosition | null;
}

export interface FlightStatusResult {
  provider: "aviationstack" | "opensky";
  notices: Msg[];
  flights: FlightInfo[];
}

export interface FlightOffer {
  flight_number: string;
  airline: string;
  origin: string;
  destination: string;
  date: string;
  departure_time: string;
  arrival_time: string;
  status: string;
  aircraft: string;
}

export interface FlightSearchResult {
  provider: string;
  notices: Msg[];
  outbound: FlightOffer[];
  return: FlightOffer[];
}

export interface ApiCallLog {
  id: number;
  api_name: string;
  endpoint: string;
  client_file: string;
  trigger_action: string;
  params: string;
  cache_hit: boolean;
  status_code: number;
  duration_ms: number;
  error_message: string;
  created_at: string;
}

export interface ApiCatalogEntry {
  name: string;
  log_names: string[];
  file: string;
  functions: string[];
  inputs: string;
  triggered_by: string;
  feeds_into: string;
  needs_key: boolean;
  env_var: string;
  configured: boolean;
}

// ---------------------------------------------------------------------------
// Strategic watch (Veille tab) and the EUR/DZD rate
// ---------------------------------------------------------------------------

/** One of the four watches of the course. */
export type WatchGroup = "technologie" | "concurrence" | "commerciale" | "societale";

export type PageStatus = "new" | "unchanged" | "changed" | "error";

export interface WatchedPage {
  id: number;
  url: string;
  name: string;
  kind: string;
  group: WatchGroup;
  /** "" until the first check. */
  status: PageStatus | "";
  /** "HTTP 403", "timeout", "content_too_short", "unreachable" or "". */
  error: string;
  checked_at: string | null;
  changed_at: string | null;
}

export interface PageChangeView {
  name: string;
  url: string;
  group: WatchGroup;
  detected_at: string;
}

export interface FeedItemView {
  title: string;
  url: string;
  source: string;
  published_at: string;
  is_new: boolean;
}

export interface FeedView {
  /** "" when the feed was never collected. */
  status: "ok" | "error" | "";
  error: string;
  checked_at: string | null;
  items: FeedItemView[];
}

/** Feeds: "media" and "social", plus one per watch topic (no "concurrence"). */
export type FeedKey = "media" | "social" | "technologie" | "commerciale" | "societale";

export interface ExchangeRate {
  rate: number;
  date: string;
  source: string;
  status: "ok" | "error";
  error: string;
  checked_at: string;
  last_success_at: string | null;
}

export interface VeilleReport {
  checked_at: string | null;
  running: boolean;
  pages: WatchedPage[];
  changes: PageChangeView[];
  feeds: Record<FeedKey, FeedView>;
  rate: ExchangeRate | null;
}
