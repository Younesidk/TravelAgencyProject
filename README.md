# Where the APIs are: a code guide

This guide shows, for every external (public) API, **where the backend fetches it** and
**where the frontend asks for it**, with a link to the exact line of code.

The browser never calls a public API directly. Every call takes this path:

```
React component                       frontend/src/pages/*.tsx, components/**/*.tsx
   │  calls api.xxx()
   ▼
API service layer (fetch)             frontend/src/services/api.ts
   │  GET/POST /api/...
   ▼
Dev proxy (Vite) or nginx (Docker)    frontend/vite.config.ts, frontend/nginx.conf
   │
   ▼
Gin router → handler                  backend/internal/handlers/
   │
   ▼
Trip orchestrator (chains the APIs)   backend/internal/services/trip_orchestrator.go
   │
   ▼
API client (one file per API)         backend/internal/clients/*_client.go
   │  HTTPS
   ▼
Public API (Geoapify, Overpass, Tavily, Open-Meteo, TimeAPI.io, AviationStack, OpenSky)
```

Links use the `#L<line>` form, which opens the file at that line on GitHub, GitLab and in
VS Code.

---

## 1. The plumbing shared by every call

### Frontend side

| What | Code |
| --- | --- |
| Base URL of the backend (`/api`) | [frontend/src/services/api.ts#L25](frontend/src/services/api.ts#L25) |
| The one function that sends every request | [`request()` — api.ts#L64](frontend/src/services/api.ts#L64) |
| The actual `fetch()` call | [api.ts#L67](frontend/src/services/api.ts#L67) |
| The `api` object: one function per backend endpoint | [api.ts#L109](frontend/src/services/api.ts#L109) |
| Dev mode: Vite forwards `/api` to `localhost:8080` | [frontend/vite.config.ts#L11](frontend/vite.config.ts#L11) |
| Docker mode: nginx forwards `/api` to the backend container | [frontend/nginx.conf#L13](frontend/nginx.conf#L13) |

### Backend side

| What | Code |
| --- | --- |
| Every client is created here, with its API key | [backend/main.go#L38](backend/main.go#L38) |
| Every REST route the frontend can call | [`NewRouter` — router.go#L25](backend/internal/handlers/router.go#L25) |
| The HTTP helper every client uses to call a public API (times the call, records it) | [`doRequest` — common.go#L137](backend/internal/clients/common.go#L137) |
| GET + JSON decode helper built on it | [`getJSON` — common.go#L177](backend/internal/clients/common.go#L177) |
| Each call is written to the `api_call_logs` table | [`RecordCall` — api_logger.go#L28](backend/internal/services/api_logger.go#L28) |
| Each call avoided thanks to the SQLite cache is written too | [`RecordCacheHit` — api_logger.go#L48](backend/internal/services/api_logger.go#L48) |
| The "link between APIs" (when each one is called and how data flows) | [trip_orchestrator.go#L1](backend/internal/services/trip_orchestrator.go#L1) |

---

## 2. API by API

Each section reads top to bottom in the order of the request: what the user clicks, how the
frontend sends it, which backend endpoint receives it, where the public API is fetched.

### 2.1 Geoapify Geocoding (city → coordinates)

Public URL: `https://api.geoapify.com/v1/geocode/search` · key `GEOAPIFY_API_KEY`

| Step | Code |
| --- | --- |
| Frontend: user clicks **Search trip** | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| Frontend: `api.searchTrip()` → `GET /api/trips/search` | [api.ts#L109](frontend/src/services/api.ts#L109) |
| Backend route | [router.go#L42](backend/internal/handlers/router.go#L42) |
| Handler validates the dates, calls the orchestrator | [`TripHandler.Search` — trip_handler.go#L35](backend/internal/handlers/trip_handler.go#L35), call at [L81](backend/internal/handlers/trip_handler.go#L81) |
| Orchestrator: only on a cache miss in `destinations` | [`ResolveDestination` — trip_orchestrator.go#L291](backend/internal/services/trip_orchestrator.go#L291), call at [L312](backend/internal/services/trip_orchestrator.go#L312) |
| **Client: fetches the public API** | [`Geocode` — geoapify_client.go#L85](backend/internal/clients/geoapify_client.go#L85), URL at [L98](backend/internal/clients/geoapify_client.go#L98), request at [L100](backend/internal/clients/geoapify_client.go#L100) |
| Base URL constant | [geoapify_client.go#L27](backend/internal/clients/geoapify_client.go#L27) |

Without a key, the orchestrator uses Open-Meteo Geocoding instead (see 2.7).

### 2.2 Geoapify Places (hotels and activities)

Public URL: `https://api.geoapify.com/v2/places` · key `GEOAPIFY_API_KEY`

| Step | Code |
| --- | --- |
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) → [api.ts#L109](frontend/src/services/api.ts#L109) |
| Backend route / handler | [router.go#L42](backend/internal/handlers/router.go#L42) → [trip_handler.go#L81](backend/internal/handlers/trip_handler.go#L81) |
| Orchestrator, hotels (cache miss only) | [`hotelsFor` — trip_orchestrator.go#L352](backend/internal/services/trip_orchestrator.go#L352), call at [L380](backend/internal/services/trip_orchestrator.go#L380) |
| Orchestrator, activities (cache miss only) | [`activitiesFor` — trip_orchestrator.go#L469](backend/internal/services/trip_orchestrator.go#L469), call at [L495](backend/internal/services/trip_orchestrator.go#L495) |
| Client entry points | [`SearchHotels` — geoapify_client.go#L154](backend/internal/clients/geoapify_client.go#L154), [`SearchActivities` — L173](backend/internal/clients/geoapify_client.go#L173) |
| **Client: fetches the public API** (circle filter in `lon,lat` order) | [`searchPlaces` — geoapify_client.go#L181](backend/internal/clients/geoapify_client.go#L181), URL at [L197](backend/internal/clients/geoapify_client.go#L197), request at [L199](backend/internal/clients/geoapify_client.go#L199) |
| Results saved to SQLite (upsert on `source_api, external_id`) | [`upsertHotels` — trip_orchestrator.go#L411](backend/internal/services/trip_orchestrator.go#L411), [`upsertActivities` — L520](backend/internal/services/trip_orchestrator.go#L520) |

### 2.3 Geoapify Routing (hotel → activity distance and time)

Public URL: `https://api.geoapify.com/v1/routing` · key `GEOAPIFY_API_KEY`

| Step | Code |
| --- | --- |
| Frontend: user clicks **Calculate routes** | [TripPlanner.tsx#L56](frontend/src/components/explorer/TripPlanner.tsx#L56) |
| Frontend: `api.routes()` → `POST /api/routes` | [api.ts#L111](frontend/src/services/api.ts#L111) |
| Backend route | [router.go#L43](backend/internal/handlers/router.go#L43) |
| Handler | [`TripHandler.Routes` — trip_handler.go#L106](backend/internal/handlers/trip_handler.go#L106), call at [L133](backend/internal/handlers/trip_handler.go#L133) |
| Orchestrator: one call per activity | [`CalculateRoutes` — trip_orchestrator.go#L795](backend/internal/services/trip_orchestrator.go#L795), call at [L831](backend/internal/services/trip_orchestrator.go#L831) |
| Client entry point (with transit fallback) | [`Route` — geoapify_client.go#L261](backend/internal/clients/geoapify_client.go#L261) |
| **Client: fetches the public API** (waypoints in `lat,lon` order) | [`route` — geoapify_client.go#L282](backend/internal/clients/geoapify_client.go#L282), URL at [L292](backend/internal/clients/geoapify_client.go#L292), request at [L294](backend/internal/clients/geoapify_client.go#L294) |

### 2.4 Overpass API (OpenStreetMap hotels and points of interest)

Public URL: `https://overpass-api.de/api/interpreter` (and mirrors) · no key

| Step | Code |
| --- | --- |
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) → [api.ts#L109](frontend/src/services/api.ts#L109) |
| Backend route / handler | [router.go#L42](backend/internal/handlers/router.go#L42) → [trip_handler.go#L81](backend/internal/handlers/trip_handler.go#L81) |
| Orchestrator, hotels (cache miss only) | [trip_orchestrator.go#L374](backend/internal/services/trip_orchestrator.go#L374) |
| Orchestrator, activities (cache miss only) | [trip_orchestrator.go#L489](backend/internal/services/trip_orchestrator.go#L489) |
| Client entry points | [`FetchHotels` — overpass_client.go#L81](backend/internal/clients/overpass_client.go#L81), [`FetchActivities` — L94](backend/internal/clients/overpass_client.go#L94) |
| The Overpass QL query | [`buildAroundQuery` — overpass_client.go#L107](backend/internal/clients/overpass_client.go#L107) |
| Tries each server in turn | [`run` — overpass_client.go#L114](backend/internal/clients/overpass_client.go#L114) |
| **Client: fetches the public API** (POST) | [`attempt` — overpass_client.go#L133](backend/internal/clients/overpass_client.go#L133), request at [L138](backend/internal/clients/overpass_client.go#L138), sent at [L145](backend/internal/clients/overpass_client.go#L145) |
| List of server URLs | [config.go#L29](backend/internal/config/config.go#L29) |

### 2.5 Tavily Search (hotel websites and local events)

Public URL: `https://api.tavily.com/search` · key `TAVILY_API_KEY`

**Events of the travel month**

| Step | Code |
| --- | --- |
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) → [api.ts#L109](frontend/src/services/api.ts#L109) |
| Backend route / handler | [router.go#L42](backend/internal/handlers/router.go#L42) → [trip_handler.go#L81](backend/internal/handlers/trip_handler.go#L81) |
| Orchestrator (cache miss only) | [`eventsFor` — trip_orchestrator.go#L572](backend/internal/services/trip_orchestrator.go#L572), call at [L589](backend/internal/services/trip_orchestrator.go#L589) |
| Client entry point | [`SearchEvents` — tavily_client.go#L132](backend/internal/clients/tavily_client.go#L132) |

**Official website of a hotel**

| Step | Code |
| --- | --- |
| Frontend: user clicks **Enrich info** (Trip Explorer) | [HotelList.tsx#L49](frontend/src/components/explorer/HotelList.tsx#L49) |
| Frontend: user clicks **Enrich** (Hotels Database) | [HotelsManager.tsx#L76](frontend/src/pages/HotelsManager.tsx#L76) |
| Frontend: `api.hotels.enrich()` → `POST /api/hotels/:id/enrich` | [api.ts#L125](frontend/src/services/api.ts#L125) |
| Backend route | [router.go#L53](backend/internal/handlers/router.go#L53) |
| Handler | [`HotelHandler.Enrich` — hotel_handler.go#L95](backend/internal/handlers/hotel_handler.go#L95), call at [L101](backend/internal/handlers/hotel_handler.go#L101) |
| Orchestrator (only if the hotel has no website yet) | [`EnrichHotel` — trip_orchestrator.go#L661](backend/internal/services/trip_orchestrator.go#L661), call at [L691](backend/internal/services/trip_orchestrator.go#L691) |
| Client entry point | [`FindHotelWebsite` — tavily_client.go#L113](backend/internal/clients/tavily_client.go#L113) |

**Both use the same request**

| Step | Code |
| --- | --- |
| **Client: fetches the public API** (POST, Bearer key) | [`Search` — tavily_client.go#L69](backend/internal/clients/tavily_client.go#L69), request at [L85](backend/internal/clients/tavily_client.go#L85), sent at [L92](backend/internal/clients/tavily_client.go#L92) |
| URL constant | [tavily_client.go#L25](backend/internal/clients/tavily_client.go#L25) |

### 2.6 HTML scraper (reads the hotel's own website)

Public URL: the hotel's website (found in OpenStreetMap or by Tavily) · no key

| Step | Code |
| --- | --- |
| Frontend: **Enrich info** / **Enrich** → `api.hotels.enrich()` | [HotelList.tsx#L49](frontend/src/components/explorer/HotelList.tsx#L49), [HotelsManager.tsx#L76](frontend/src/pages/HotelsManager.tsx#L76) → [api.ts#L125](frontend/src/services/api.ts#L125) |
| Backend route / handler | [router.go#L53](backend/internal/handlers/router.go#L53) → [hotel_handler.go#L101](backend/internal/handlers/hotel_handler.go#L101) |
| Orchestrator: right after Tavily | [trip_orchestrator.go#L711](backend/internal/services/trip_orchestrator.go#L711) |
| **Client: fetches the website** (5 s timeout) | [`ScrapeHotelSite` — scraper_client.go#L103](backend/internal/clients/scraper_client.go#L103), request at [L112](backend/internal/clients/scraper_client.go#L112), sent at [L120](backend/internal/clients/scraper_client.go#L120) |
| Safety checks (no booking sites, no private IPs) | [`checkScrapeTarget` — scraper_client.go#L167](backend/internal/clients/scraper_client.go#L167) |
| What is extracted with goquery | [e-mail L225](backend/internal/clients/scraper_client.go#L225), [phone L275](backend/internal/clients/scraper_client.go#L275), [description L190](backend/internal/clients/scraper_client.go#L190), [og:image L205](backend/internal/clients/scraper_client.go#L205) |

### 2.7 Open-Meteo (forecast, historical archive, geocoding fallback)

Public URLs (no key):
`https://api.open-meteo.com/v1/forecast` ·
`https://archive-api.open-meteo.com/v1/archive` ·
`https://geocoding-api.open-meteo.com/v1/search`

| Step | Code |
| --- | --- |
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) → [api.ts#L109](frontend/src/services/api.ts#L109) |
| Backend route / handler | [router.go#L42](backend/internal/handlers/router.go#L42) → [trip_handler.go#L81](backend/internal/handlers/trip_handler.go#L81) |
| Orchestrator: weather, every search | [trip_orchestrator.go#L247](backend/internal/services/trip_orchestrator.go#L247) |
| Orchestrator: geocoding fallback (no Geoapify key) | [trip_orchestrator.go#L315](backend/internal/services/trip_orchestrator.go#L315), [L319](backend/internal/services/trip_orchestrator.go#L319) |
| Client: chooses forecast (≤ 16 days) or archive | [`TripWeather` — weather_client.go#L97](backend/internal/clients/weather_client.go#L97) |
| **Client: fetches the forecast** (daily + hourly) | [`forecast` — weather_client.go#L146](backend/internal/clients/weather_client.go#L146), request at [L157](backend/internal/clients/weather_client.go#L157) |
| **Client: fetches the archive** (historical average) | [`historicalAverage` — weather_client.go#L190](backend/internal/clients/weather_client.go#L190), request at [L207](backend/internal/clients/weather_client.go#L207) |
| **Client: fetches geocoding** | [`GeocodeCity` — weather_client.go#L337](backend/internal/clients/weather_client.go#L337), request at [L345](backend/internal/clients/weather_client.go#L345) |
| URL constants | [weather_client.go#L25](backend/internal/clients/weather_client.go#L25) |

### 2.8 TimeAPI.io (local time and time zone)

Public URL: `https://timeapi.io/api/v1/timezone/coordinate` · no key

| Step | Code |
| --- | --- |
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) → [api.ts#L109](frontend/src/services/api.ts#L109) |
| Backend route / handler | [router.go#L42](backend/internal/handlers/router.go#L42) → [trip_handler.go#L81](backend/internal/handlers/trip_handler.go#L81) |
| Orchestrator: every search | [trip_orchestrator.go#L238](backend/internal/services/trip_orchestrator.go#L238) |
| **Client: fetches the public API** | [`LocalTime` — time_client.go#L55](backend/internal/clients/time_client.go#L55), request at [L61](backend/internal/clients/time_client.go#L61) |
| Fallback through Open-Meteo if TimeAPI.io fails | [`localTimeFromOpenMeteo` — time_client.go#L100](backend/internal/clients/time_client.go#L100), request at [L109](backend/internal/clients/time_client.go#L109) |
| URL constant | [time_client.go#L21](backend/internal/clients/time_client.go#L21) |

### 2.9 AviationStack (flight status and flight search)

Public URL: `https://api.aviationstack.com/v1` · key `AVIATIONSTACK_API_KEY`

Flights do not depend on any other API, so the handler calls the client directly (no
orchestrator step).

| Step | Code |
| --- | --- |
| Frontend: **Check status**, by flight number / by airport | [FlightTracker.tsx#L81](frontend/src/pages/FlightTracker.tsx#L81) / [L82](frontend/src/pages/FlightTracker.tsx#L82) |
| Frontend: **Search** flights | [FlightTracker.tsx#L384](frontend/src/pages/FlightTracker.tsx#L384) |
| Frontend: `GET /api/flights/status` | [`statusByNumber` — api.ts#L144](frontend/src/services/api.ts#L144), [`statusByAirport` — L146](frontend/src/services/api.ts#L146) |
| Frontend: `GET /api/flights/search` | [`search` — api.ts#L148](frontend/src/services/api.ts#L148) |
| Backend routes | [router.go#L66](backend/internal/handlers/router.go#L66), [L67](backend/internal/handlers/router.go#L67) |
| Handler: status | [`FlightHandler.Status` — flight_handler.go#L23](backend/internal/handlers/flight_handler.go#L23), calls at [L34](backend/internal/handlers/flight_handler.go#L34) and [L51](backend/internal/handlers/flight_handler.go#L51) |
| Handler: search (dates validated first) | [`FlightHandler.Search` — flight_handler.go#L65](backend/internal/handlers/flight_handler.go#L65), call at [L94](backend/internal/handlers/flight_handler.go#L94) |
| Client entry points | [`StatusByFlightNumber` — flight_client.go#L318](backend/internal/clients/flight_client.go#L318), [`StatusByAirport` — L362](backend/internal/clients/flight_client.go#L362), [`SearchFlights` — L506](backend/internal/clients/flight_client.go#L506) |
| Endpoints used | `/flights` at [L336](backend/internal/clients/flight_client.go#L336), [L377](backend/internal/clients/flight_client.go#L377), [L588](backend/internal/clients/flight_client.go#L588); `/flightsFuture` at [L649](backend/internal/clients/flight_client.go#L649) |
| **Client: fetches the public API** | [`aviationGet` — flight_client.go#L233](backend/internal/clients/flight_client.go#L233), request at [L240](backend/internal/clients/flight_client.go#L240), sent at [L244](backend/internal/clients/flight_client.go#L244) |
| Base URL | [config.go#L56](backend/internal/config/config.go#L56) |

### 2.10 OpenSky Network (live flight position, fallback)

Public URL: `https://opensky-network.org/api/states/all` · no key

Used by flight-number status when AviationStack has no key or fails.

| Step | Code |
| --- | --- |
| Frontend: **Check status** by flight number | [FlightTracker.tsx#L81](frontend/src/pages/FlightTracker.tsx#L81) → [api.ts#L144](frontend/src/services/api.ts#L144) |
| Backend route / handler | [router.go#L66](backend/internal/handlers/router.go#L66) → [flight_handler.go#L34](backend/internal/handlers/flight_handler.go#L34) |
| Falls back from AviationStack | [`StatusByFlightNumber` — flight_client.go#L318](backend/internal/clients/flight_client.go#L318) |
| Converts `AF1234` into the callsign `AFR1234` | [`callsignFor` — flight_client.go#L404](backend/internal/clients/flight_client.go#L404) |
| **Client: fetches the public API** | [`openSkyStatus` — flight_client.go#L426](backend/internal/clients/flight_client.go#L426), request at [L432](backend/internal/clients/flight_client.go#L432), sent at [L436](backend/internal/clients/flight_client.go#L436) |
| URL constant | [flight_client.go#L36](backend/internal/clients/flight_client.go#L36) |

---

## 3. Summary: one table

| Public API | Fetched in (backend) | Triggered by (orchestrator / handler) | Asked for by (frontend) |
| --- | --- | --- | --- |
| Geoapify Geocoding | [geoapify_client.go#L100](backend/internal/clients/geoapify_client.go#L100) | [trip_orchestrator.go#L312](backend/internal/services/trip_orchestrator.go#L312) | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| Geoapify Places | [geoapify_client.go#L199](backend/internal/clients/geoapify_client.go#L199) | [trip_orchestrator.go#L380](backend/internal/services/trip_orchestrator.go#L380), [L495](backend/internal/services/trip_orchestrator.go#L495) | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| Geoapify Routing | [geoapify_client.go#L294](backend/internal/clients/geoapify_client.go#L294) | [trip_orchestrator.go#L831](backend/internal/services/trip_orchestrator.go#L831) | [TripPlanner.tsx#L56](frontend/src/components/explorer/TripPlanner.tsx#L56) |
| Overpass | [overpass_client.go#L145](backend/internal/clients/overpass_client.go#L145) | [trip_orchestrator.go#L374](backend/internal/services/trip_orchestrator.go#L374), [L489](backend/internal/services/trip_orchestrator.go#L489) | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| Tavily (events) | [tavily_client.go#L92](backend/internal/clients/tavily_client.go#L92) | [trip_orchestrator.go#L589](backend/internal/services/trip_orchestrator.go#L589) | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| Tavily (hotel website) | [tavily_client.go#L92](backend/internal/clients/tavily_client.go#L92) | [trip_orchestrator.go#L691](backend/internal/services/trip_orchestrator.go#L691) | [HotelList.tsx#L49](frontend/src/components/explorer/HotelList.tsx#L49), [HotelsManager.tsx#L76](frontend/src/pages/HotelsManager.tsx#L76) |
| Scraper | [scraper_client.go#L120](backend/internal/clients/scraper_client.go#L120) | [trip_orchestrator.go#L711](backend/internal/services/trip_orchestrator.go#L711) | [HotelList.tsx#L49](frontend/src/components/explorer/HotelList.tsx#L49), [HotelsManager.tsx#L76](frontend/src/pages/HotelsManager.tsx#L76) |
| Open-Meteo Forecast | [weather_client.go#L157](backend/internal/clients/weather_client.go#L157) | [trip_orchestrator.go#L247](backend/internal/services/trip_orchestrator.go#L247) | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| Open-Meteo Archive | [weather_client.go#L207](backend/internal/clients/weather_client.go#L207) | [trip_orchestrator.go#L247](backend/internal/services/trip_orchestrator.go#L247) | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| Open-Meteo Geocoding | [weather_client.go#L345](backend/internal/clients/weather_client.go#L345) | [trip_orchestrator.go#L315](backend/internal/services/trip_orchestrator.go#L315) | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| TimeAPI.io | [time_client.go#L61](backend/internal/clients/time_client.go#L61) | [trip_orchestrator.go#L238](backend/internal/services/trip_orchestrator.go#L238) | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| AviationStack | [flight_client.go#L244](backend/internal/clients/flight_client.go#L244) | [flight_handler.go#L34](backend/internal/handlers/flight_handler.go#L34), [L51](backend/internal/handlers/flight_handler.go#L51), [L94](backend/internal/handlers/flight_handler.go#L94) | [FlightTracker.tsx#L81](frontend/src/pages/FlightTracker.tsx#L81), [L384](frontend/src/pages/FlightTracker.tsx#L384) |
| OpenSky | [flight_client.go#L436](backend/internal/clients/flight_client.go#L436) | [flight_handler.go#L34](backend/internal/handlers/flight_handler.go#L34) | [FlightTracker.tsx#L81](frontend/src/pages/FlightTracker.tsx#L81) |

---

## 4. Our own REST API (backend ↔ frontend)

Every endpoint the frontend calls. The endpoints not listed in section 2 only read or
write SQLite; they call no public API.

| Endpoint | Backend route | Frontend function | Used in |
| --- | --- | --- | --- |
| `GET /api/trips/search` | [router.go#L42](backend/internal/handlers/router.go#L42) | [`api.searchTrip` L109](frontend/src/services/api.ts#L109) | [TripExplorer.tsx#L38](frontend/src/pages/TripExplorer.tsx#L38) |
| `POST /api/routes` | [router.go#L43](backend/internal/handlers/router.go#L43) | [`api.routes` L111](frontend/src/services/api.ts#L111) | [TripPlanner.tsx#L56](frontend/src/components/explorer/TripPlanner.tsx#L56) |
| `GET /api/destinations` | [router.go#L44](backend/internal/handlers/router.go#L44) | [`api.destinations` L114](frontend/src/services/api.ts#L114) | [HotelsManager.tsx#L52](frontend/src/pages/HotelsManager.tsx#L52) |
| `GET /api/activities` | [router.go#L45](backend/internal/handlers/router.go#L45) | [`api.activities` L116](frontend/src/services/api.ts#L116) | [MyBookings.tsx#L323](frontend/src/pages/MyBookings.tsx#L323) |
| `GET /api/hotels` | [router.go#L48](backend/internal/handlers/router.go#L48) | [`api.hotels.list` L120](frontend/src/services/api.ts#L120) | [HotelsManager.tsx#L47](frontend/src/pages/HotelsManager.tsx#L47) |
| `POST /api/hotels` | [router.go#L49](backend/internal/handlers/router.go#L49) | [`api.hotels.create` L122](frontend/src/services/api.ts#L122) | [HotelsManager.tsx#L420](frontend/src/pages/HotelsManager.tsx#L420) |
| `PUT /api/hotels/:id` | [router.go#L51](backend/internal/handlers/router.go#L51) | [`api.hotels.update` L123](frontend/src/services/api.ts#L123) | [HotelsManager.tsx#L421](frontend/src/pages/HotelsManager.tsx#L421) |
| `DELETE /api/hotels/:id` | [router.go#L52](backend/internal/handlers/router.go#L52) | [`api.hotels.remove` L124](frontend/src/services/api.ts#L124) | [HotelsManager.tsx#L90](frontend/src/pages/HotelsManager.tsx#L90) |
| `POST /api/hotels/:id/enrich` | [router.go#L53](backend/internal/handlers/router.go#L53) | [`api.hotels.enrich` L125](frontend/src/services/api.ts#L125) | [HotelList.tsx#L49](frontend/src/components/explorer/HotelList.tsx#L49), [HotelsManager.tsx#L76](frontend/src/pages/HotelsManager.tsx#L76) |
| `GET /api/bookings` | [router.go#L56](backend/internal/handlers/router.go#L56) | [`api.bookings.list` L131](frontend/src/services/api.ts#L131) | [MyBookings.tsx#L44](frontend/src/pages/MyBookings.tsx#L44) |
| `POST /api/bookings` | [router.go#L57](backend/internal/handlers/router.go#L57) | [`api.bookings.create` L132](frontend/src/services/api.ts#L132) | [BookHotelModal.tsx#L98](frontend/src/components/explorer/BookHotelModal.tsx#L98) |
| `PUT /api/bookings/:id` | [router.go#L59](backend/internal/handlers/router.go#L59) | [`api.bookings.update` L133](frontend/src/services/api.ts#L133) | [MyBookings.tsx#L535](frontend/src/pages/MyBookings.tsx#L535), [FlightTracker.tsx#L641](frontend/src/pages/FlightTracker.tsx#L641) |
| `DELETE /api/bookings/:id` | [router.go#L60](backend/internal/handlers/router.go#L60) | [`api.bookings.remove` L135](frontend/src/services/api.ts#L135) | [MyBookings.tsx#L193](frontend/src/pages/MyBookings.tsx#L193) |
| `POST /api/bookings/:id/cancel` | [router.go#L61](backend/internal/handlers/router.go#L61) | [`api.bookings.cancel` L134](frontend/src/services/api.ts#L134) | [MyBookings.tsx#L183](frontend/src/pages/MyBookings.tsx#L183) |
| `POST /api/bookings/:id/activities` | [router.go#L62](backend/internal/handlers/router.go#L62) | [`api.bookings.addActivity` L136](frontend/src/services/api.ts#L136) | [MyBookings.tsx#L363](frontend/src/pages/MyBookings.tsx#L363) |
| `DELETE /api/bookings/:id/activities/:activityId` | [router.go#L63](backend/internal/handlers/router.go#L63) | [`api.bookings.removeActivity` L138](frontend/src/services/api.ts#L138) | [MyBookings.tsx#L271](frontend/src/pages/MyBookings.tsx#L271) |
| `GET /api/flights/status` | [router.go#L66](backend/internal/handlers/router.go#L66) | [`api.flights.statusByNumber` L144](frontend/src/services/api.ts#L144), [`statusByAirport` L146](frontend/src/services/api.ts#L146) | [FlightTracker.tsx#L81](frontend/src/pages/FlightTracker.tsx#L81) |
| `GET /api/flights/search` | [router.go#L67](backend/internal/handlers/router.go#L67) | [`api.flights.search` L148](frontend/src/services/api.ts#L148) | [FlightTracker.tsx#L384](frontend/src/pages/FlightTracker.tsx#L384) |
| `GET /api/logs` | [router.go#L70](backend/internal/handlers/router.go#L70) | [`api.logs.list` L156](frontend/src/services/api.ts#L156) | [ApiInspector.tsx#L58](frontend/src/pages/ApiInspector.tsx#L58) |
| `DELETE /api/logs` | [router.go#L71](backend/internal/handlers/router.go#L71) | [`api.logs.clear` L157](frontend/src/services/api.ts#L157) | [ApiInspector.tsx#L82](frontend/src/pages/ApiInspector.tsx#L82) |
| `GET /api/meta/apis` | [router.go#L72](backend/internal/handlers/router.go#L72) | [`api.catalog` L159](frontend/src/services/api.ts#L159) | [ApiInspector.tsx#L70](frontend/src/pages/ApiInspector.tsx#L70) |

For the inputs each public API receives and how each answer is parsed, see
[API_MAP.md](API_MAP.md).
