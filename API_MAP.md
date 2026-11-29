# API map

Every external API used by the application, where its code lives, what it receives, how
its answer is read, when it is called, and where its output goes.

All client files are in `backend/internal/clients/`. The chaining is in
`backend/internal/services/trip_orchestrator.go`.

## 1. Reference table

| # | External API | Go file | Exported functions | Key |
| --- | --- | --- | --- | --- |
| 1 | Geoapify Geocoding | `geoapify_client.go` | `Geocode` | `GEOAPIFY_API_KEY` |
| 2 | Geoapify Places | `geoapify_client.go` | `SearchHotels`, `SearchActivities` | `GEOAPIFY_API_KEY` |
| 3 | Geoapify Routing | `geoapify_client.go` | `Route` | `GEOAPIFY_API_KEY` |
| 4 | Overpass API (OpenStreetMap) | `overpass_client.go` | `FetchHotels`, `FetchActivities` | none |
| 5 | Tavily Search | `tavily_client.go` | `Search`, `FindHotelWebsite`, `SearchEvents` | `TAVILY_API_KEY` |
| 6 | HTML scraper (goquery) | `scraper_client.go` | `ScrapeHotelSite` | none |
| 7 | Open-Meteo Forecast | `weather_client.go` | `TripWeather` | none |
| 8 | Open-Meteo Archive | `weather_client.go` | `TripWeather` | none |
| 9 | Open-Meteo Geocoding | `weather_client.go` | `GeocodeCity` | none |
| 10 | TimeAPI.io | `time_client.go` | `LocalTime` | none |
| 11 | AviationStack | `flight_client.go` | `StatusByFlightNumber`, `StatusByAirport`, `SearchFlights` | `AVIATIONSTACK_API_KEY` |
| 12 | OpenSky Network | `flight_client.go` | `StatusByFlightNumber` (fallback) | none |

`common.go` is not an API: it holds the HTTP helper `doRequest` that times each call and
reports it to the `Recorder`, which `services/api_logger.go` turns into `api_call_logs` rows.

## 2. Detail per API

### 1. Geoapify Geocoding: `geoapify_client.go`, `Geocode(ctx, city)`

| | |
| --- | --- |
| Request | `GET https://api.geoapify.com/v1/geocode/search` |
| Inputs | `text` = city typed by the user, `type=city`, `limit=1`, `lang=en`, `format=json` |
| Parsing | `results[0]`: `city` (or `name`), `country`, `lat`, `lon`, `timezone.name` into `GeocodeResult` |
| Triggered | Trip search, only on a cache miss in `destinations` |
| Output goes to | `destinations` row. Its `lat`/`lon` are the input of Overpass, Geoapify Places, Open-Meteo, TimeAPI.io and, through hotel and activity rows, Geoapify Routing |
| No key | `GeocodeCity` (Open-Meteo Geocoding, #9) is used and the search result says so |

### 2. Geoapify Places: `geoapify_client.go`, `SearchHotels(ctx, lat, lon, radiusM, minStars)`, `SearchActivities(ctx, lat, lon, radiusM, category)`

| | |
| --- | --- |
| Request | `GET https://api.geoapify.com/v2/places` |
| Inputs | `categories` (`accommodation.hotel`, or the mapping of `attraction`, `museum`, `restaurant`, `park`), `filter=circle:LON,LAT,RADIUS`, `bias=proximity:LON,LAT`, `limit=40` |
| Coordinate order | **lon,lat** for `filter` and `bias` (the opposite of Routing) |
| Parsing | GeoJSON `features[].properties`: `place_id`, `name`, `address_line2`, `lat`, `lon`, `website`, `opening_hours`, `contact.phone`, `contact.email`, and the raw OSM tags in `datasource.raw` (`stars`, `osm_type`, `osm_id`) into `POI`. `minStars` is applied on the parsed `stars` |
| Triggered | Trip search, on a cache miss for hotels or for the chosen activity category |
| Output goes to | `hotels` and `activities` (upsert on `(source_api, external_id)` with `source_api = geoapify`, `external_id = place_id`). Places already returned by Overpass are dropped: same OSM reference, or same name within 150 m |

### 3. Geoapify Routing: `geoapify_client.go`, `Route(ctx, fromLat, fromLon, toLat, toLon, mode)`

| | |
| --- | --- |
| Request | `GET https://api.geoapify.com/v1/routing` |
| Inputs | `waypoints=LAT,LON\|LAT,LON` (hotel then activity), `mode` = `drive`, `transit`, `walk` or `bicycle` |
| Coordinate order | **lat,lon** |
| Parsing | `features[0].properties.distance` (metres) and `.time` (seconds) into `RouteResult`. If `transit` fails, `approximated_transit` is tried and flagged |
| Triggered | "Calculate routes" button, one call per planned activity (`CalculateRoutes`) |
| Inputs come from | `hotels.lat/lon` and `activities.lat/lon`, rows produced by Overpass or Geoapify Places |
| No key | Straight-line (haversine) distance, labelled as such, with a notice naming the key |

### 4. Overpass API: `overpass_client.go`, `FetchHotels(ctx, lat, lon, radiusM, minStars)`, `FetchActivities(ctx, lat, lon, radiusM, category)`

| | |
| --- | --- |
| Request | `POST <endpoint>/api/interpreter`, form field `data` = Overpass QL |
| Query | `[out:json][timeout:25]; nwr<selector>["name"](around:RADIUS,LAT,LON); out center tags N;` |
| Selectors | hotels `["tourism"="hotel"]` plus `["stars"~"^[N-9]"]` when `minStars > 0`; `attraction` = `tourism=attraction`, `museum` = `tourism=museum`, `restaurant` = `amenity=restaurant`, `park` = `leisure=park` |
| Parsing | `elements[]`: `type` + `id` (the external id, for example `node/251127867`), `lat`/`lon` or `center`, tags `name`, `stars`, `website`, `phone`, `email`, `opening_hours`, `addr:*` into `POI` |
| Timeouts | Server side `[timeout:25]`, client side 30 s per attempt. On timeout, 429 or 5xx the next endpoint of `OVERPASS_URLS` is tried. A search gives one whole lookup (all mirrors) a budget with `context.WithTimeout`: 5 s when Geoapify Places is configured and can answer instead, 25 s when Overpass is the only provider. If the other provider answered, the failure is not shown in the search (it is still in `api_call_logs`). An HTTP 200 carrying a `runtime error` remark counts as a failure |
| Triggered | Trip search, on a cache miss for hotels or for the chosen activity category |
| Output goes to | `hotels` and `activities` (upsert, `source_api = overpass`). Hotel names then feed Tavily; websites feed the scraper; coordinates feed Routing |

### 5. Tavily Search: `tavily_client.go`, `FindHotelWebsite(ctx, hotelName, city, country)`, `SearchEvents(ctx, city, country, month, year)`

| | |
| --- | --- |
| Request | `POST https://api.tavily.com/search`, header `Authorization: Bearer <key>` |
| Inputs | JSON `query`, `search_depth=basic`, `max_results`, `exclude_domains` (booking platforms and social networks, for the website search) |
| Parsing | `results[]`: `title`, `url`, `content`, `score`. `FindHotelWebsite` returns the root URL of the first result that is not a booking platform |
| Triggered | `FindHotelWebsite`: "Get contact details" button, only when the hotel has no website yet. `SearchEvents`: trip search, on a cache miss for (destination, month) |
| Inputs come from | `hotels.name` and `destinations.name/country`, rows produced by Overpass, Geoapify or a manual entry |
| Output goes to | `hotels.website`, which is the input of the scraper; `activities` rows with `category = event`, `source_api = tavily`, `event_date = YYYY-MM` |

### 6. HTML scraper: `scraper_client.go`, `ScrapeHotelSite(ctx, url)`

| | |
| --- | --- |
| Request | `GET <hotel website>` with a 5 s total timeout and an identifying User-Agent |
| Inputs | A website URL from OpenStreetMap tags, Tavily, or typed by the agency |
| Parsing (goquery) | e-mail: `a[href^="mailto:"]`, else a pattern in the text. Phone: `a[href^="tel:"]`, else an international number in the text. Description: `meta[name=description]` or `og:description`. Image: `og:image` resolved to an absolute URL |
| Safety | http/https only, 2 MiB read at most, booking platforms and social networks refused (including through redirects), private and loopback addresses refused, every failure returned as an error |
| Triggered | "Get contact details" button, unless the hotel was enriched in the last 7 days |
| Output goes to | `hotels.email`, `phone` (only if empty), `description`, `image_url`, `enriched_at` |

### 7 and 8. Open-Meteo Forecast and Archive: `weather_client.go`, `TripWeather(ctx, lat, lon, checkIn, checkOut, today)`

| | |
| --- | --- |
| Forecast request | `GET https://api.open-meteo.com/v1/forecast` |
| Forecast inputs | `latitude`, `longitude`, `start_date`, `end_date`, `timezone=auto`, `daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max`, `hourly=temperature_2m,precipitation_probability,weathercode` |
| Archive request | `GET https://archive-api.open-meteo.com/v1/archive` |
| Archive inputs | same coordinates, the trip's days shifted back to the latest fully archived year, `daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum` |
| Which one | Check-in within 16 days of today: Forecast (clipped at day 16, with a notice). Later: Archive |
| Parsing | Parallel arrays under `daily` and `hourly` into `DailyWeather[]` and `HourlyWeather[]`. Archive days are averaged into `SeasonalAverage` (average high, average low, total rain, rainy days) and the report is labelled `historical_average` |
| Triggered | Every trip search (not cached) |
| Inputs come from | `destinations.lat/lon` and the validated trip dates |
| Output goes to | The weather card of the Plan a trip page |

### 9. Open-Meteo Geocoding: `weather_client.go`, `GeocodeCity(ctx, city)`

| | |
| --- | --- |
| Request | `GET https://geocoding-api.open-meteo.com/v1/search` with `name`, `count=1` |
| Parsing | `results[0]`: `name`, `country`, `latitude`, `longitude`, `timezone` |
| Triggered | Trip search on a destination cache miss, only when Geoapify has no key or fails |
| Output goes to | `destinations` (`source_api = open-meteo`) |

### 10. TimeAPI.io: `time_client.go`, `LocalTime(ctx, lat, lon)`

| | |
| --- | --- |
| Request | `GET https://timeapi.io/api/v1/timezone/coordinate` with `latitude`, `longitude` |
| Parsing | `timezone`, `local_time`, `current_utc_offset_seconds`, `day_of_week`, `dst_active` into `LocalTime` |
| Fallback | Open-Meteo `forecast?timezone=auto` gives the zone name and UTC offset; the local time is computed from them |
| Triggered | Every trip search (not cached) |
| Output goes to | The local time card; `destinations.timezone` |

### 11. AviationStack: `flight_client.go`

| Function | Request | Inputs | Parsing |
| --- | --- | --- | --- |
| `StatusByFlightNumber(ctx, flightNumber)` | `GET /v1/flights` | `flight_iata` (or `flight_icao` for a 3-letter prefix), `limit=10` | `data[]`: `flight_status`, `flight_date`, `airline.name`, `departure` and `arrival` (`airport`, `iata`, `terminal`, `gate`, `scheduled`, `estimated`, `actual`, `delay`), `live` position |
| `StatusByAirport(ctx, airport, direction)` | `GET /v1/flights` | `dep_iata` or `arr_iata`, `limit=30` | same, code-share duplicates removed |
| `SearchFlights(ctx, origin, destination, departureDate, returnDate, today)` | `GET /v1/flightsFuture` for dates more than 7 days ahead (paid plans), otherwise `GET /v1/flights` | `iataCode`, `type=departure`, `date`; or `dep_iata`, `arr_iata`, `limit=50` | `FlightOffer[]` for the outbound leg and, when a return date is given, for the reverse route |

Errors arrive as `{"error":{"code","message"}}` and are returned as readable messages.
Triggered from the Flights page. A selected flight is written to `bookings.flight_number`,
`return_flight_number`, `flight_origin`, `flight_destination`, `flight_departure_date`,
`flight_return_date`, after the flight date rules of the validator.

### 12. OpenSky Network: `flight_client.go`, inside `StatusByFlightNumber`

| | |
| --- | --- |
| Request | `GET https://opensky-network.org/api/states/all` |
| Inputs | none; the flight number is converted to an ICAO callsign with a built-in airline table (`AF1234` to `AFR1234`) and matched in the answer |
| Parsing | `states[]` arrays: index 1 callsign, 2 origin country, 5 longitude, 6 latitude, 7 altitude, 8 on ground, 9 speed, 10 heading |
| Triggered | Flight status by number when AviationStack has no key or fails |
| Limits | Live position only: no schedule, gate or delay |

## 3. The link between the APIs

Documented in full at the top of `backend/internal/services/trip_orchestrator.go`.

```
city name (user)
   |
   v
[1 Geoapify Geocoding | 9 Open-Meteo Geocoding] --> destinations(lat, lon, country, timezone)
   |
   |  lat/lon                     + radius, category, min_stars (user)
   +--> [4 Overpass] -----------+
   +--> [2 Geoapify Places] ----+--> de-duplicate --> UPSERT hotels, activities
   |
   +--> [7/8 Open-Meteo] + trip dates --> weather report
   +--> [10 TimeAPI.io] ----------------> local time, destinations.timezone
   |
   |  city + country + travel month
   +--> [5 Tavily events] --------------> UPSERT activities (category event)

hotels.name + destination  --> [5 Tavily website] --> hotels.website
hotels.website             --> [6 Scraper] -------> hotels.email, phone, description, image_url, enriched_at
hotels.lat/lon + activities.lat/lon + mode --> [3 Geoapify Routing] --> distance, duration
flight number / airports + dates --> [11 AviationStack | 12 OpenSky] --> bookings.flight_*
```

### When each call happens

| User action | `trigger_action` in the log | APIs called | Cached in SQLite |
| --- | --- | --- | --- |
| Search trip | `trip_search` | Geocoding (miss only), TimeAPI.io, Open-Meteo, Overpass + Geoapify Places for hotels (miss only) and for activities (miss only), Tavily events (miss only) | destination: no expiry. Hotels, activities, events: 24 h per exact query |
| Get contact details | `hotel_enrich` | Tavily (only if no website), scraper | 7 days per hotel |
| Calculate routes | `route_calculation` | Geoapify Routing, one call per activity | no |
| Check status | `flight_status` | AviationStack, or OpenSky | no |
| Search flights | `flight_search` | AviationStack | no |

Steps after geocoding run in parallel (goroutines), since they only need the coordinates.

### Cache-aside keys (`sync_records.cache_key`)

| Data set | Key |
| --- | --- |
| Hotels | `hotels\|dest=<id>\|radius=<m>\|min_stars=<n>` |
| Activities | `activities\|dest=<id>\|category=<c>\|radius=<m>` |
| Events | `events\|dest=<id>\|month=<YYYY-MM>` |

A key younger than `CACHE_TTL_HOURS` is a cache hit: the rows are read from SQLite, no API
is called, and a row with `cache_hit = true` is written to `api_call_logs` for each API that
was spared. Adding `refresh=true` to `GET /api/trips/search` forces a miss.

## 4. SQLite tables

| Table | Written by | Referenced by |
| --- | --- | --- |
| `destinations` | `ResolveDestination` (geocoding) | `hotels`, `activities`, `bookings` (FK `destination_id`) |
| `hotels` | `upsertHotels` (Overpass, Geoapify), `EnrichHotel` (Tavily, scraper), `HotelService` (manual CRUD) | `bookings.hotel_id` (FK, delete restricted) |
| `activities` | `upsertActivities` (Overpass, Geoapify), `eventsFor` (Tavily) | `booking_activities.activity_id` |
| `bookings` | `BookingService` | `booking_activities.booking_id` (FK, cascade) |
| `booking_activities` | `BookingService.Create`, `AddActivity`, `RemoveActivity` | |
| `api_call_logs` | `APILogger.RecordCall` (real calls), `RecordCacheHit` (avoided calls) | read by `GET /api/logs` |
| `sync_records` | `markSynced` | read by `isFresh` |

Hotels and activities carry two references: the internal primary key `id`, used by foreign
keys, and the unique composite key `(source_api, external_id)`, used as the conflict target
of the upsert so that fetching the same place again updates its row.

## 5. REST endpoints (`backend/internal/handlers/router.go`)

| Method and path | Handler | Purpose |
| --- | --- | --- |
| `GET /api/trips/search` | `TripHandler.Search` | `destination`, `check_in_date`, `check_out_date`, `radius`, `category`, `min_stars`, `refresh` |
| `POST /api/routes` | `TripHandler.Routes` | `hotel_id`, `activity_ids`, `mode` |
| `GET /api/destinations` | `TripHandler.Destinations` | stored cities |
| `GET /api/activities?destination_id=` | `TripHandler.Activities` | stored activities of a city |
| `GET /api/hotels` | `HotelHandler.List` | filters `destination_id`, `source_api`, `q` |
| `POST /api/hotels` | `HotelHandler.Create` | manual agency hotel |
| `GET /api/hotels/:id` | `HotelHandler.Get` | |
| `PUT /api/hotels/:id` | `HotelHandler.Update` | price, stars, details |
| `DELETE /api/hotels/:id` | `HotelHandler.Delete` | 409 if a booking references it |
| `POST /api/hotels/:id/enrich` | `HotelHandler.Enrich` | Tavily + scraper, `?force=true` to ignore the cache |
| `GET /api/bookings` | `BookingHandler.List` | |
| `POST /api/bookings` | `BookingHandler.Create` | with optional flight and activities |
| `GET /api/bookings/:id` | `BookingHandler.Get` | |
| `PUT /api/bookings/:id` | `BookingHandler.Update` | full re-validation |
| `POST /api/bookings/:id/cancel` | `BookingHandler.Cancel` | status `cancelled` |
| `DELETE /api/bookings/:id` | `BookingHandler.Delete` | |
| `POST /api/bookings/:id/activities` | `BookingHandler.AddActivity` | `activity_id`, `scheduled_date`, `scheduled_time`, `notes` |
| `DELETE /api/bookings/:id/activities/:activityId` | `BookingHandler.RemoveActivity` | |
| `GET /api/flights/status` | `FlightHandler.Status` | `flight_number`, or `airport` + `direction` |
| `GET /api/flights/search` | `FlightHandler.Search` | `origin`, `destination`, `departure_date`, `return_date` |
| `GET /api/logs` | `LogHandler.List` | `limit`, `api_name`, `trigger` |
| `DELETE /api/logs` | `LogHandler.Clear` | |
| `GET /api/meta/apis` | `LogHandler.Catalog` | API to file map and key status |
| `GET /api/health` | inline | liveness |

Status codes: `400` validation (per-field messages), `404` unknown record or city, `409`
conflict with existing data, `502` an external API failed, `503` a required API key is
missing (the message names the variable).
