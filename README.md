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
Public API (Geoapify, Overpass, Tavily, Open-Meteo, TimeAPI.io, AviationStack, OpenSky,
            Google News, Mastodon, Bank of Algeria, watched pages)
```

Links use the `#L<line>` form, which opens the file at that line on GitHub, GitLab and in
VS Code.

---

## 1. The plumbing shared by every call

### Frontend side

| What | Code |
| --- | --- |
| Base URL of the backend (`/api`) | [frontend/src/services/api.ts#L29](frontend/src/services/api.ts#L29) |
| The one function that sends every request | [`request()` — api.ts#L86](frontend/src/services/api.ts#L86) |
| The actual `fetch()` call | [api.ts#L89](frontend/src/services/api.ts#L89) |
| The `api` object: one function per backend endpoint | [api.ts#L140](frontend/src/services/api.ts#L140) |
| Dev mode: Vite forwards `/api` to `localhost:8080` | [frontend/vite.config.ts#L11](frontend/vite.config.ts#L11) |
| Docker mode: nginx forwards `/api` to the backend container | [frontend/nginx.conf#L13](frontend/nginx.conf#L13) |

### Backend side

| What | Code |
| --- | --- |
| Every client is created here, with its API key | [backend/main.go#L38](backend/main.go#L38) |
| Every REST route the frontend can call | [`NewRouter` — router.go#L26](backend/internal/handlers/router.go#L26) |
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
| Frontend: user clicks **Search trip** | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| Frontend: `api.searchTrip()` → `GET /api/trips/search` | [api.ts#L140](frontend/src/services/api.ts#L140) |
| Backend route | [router.go#L44](backend/internal/handlers/router.go#L44) |
| Handler validates the dates, calls the orchestrator | [`TripHandler.Search` — trip_handler.go#L36](backend/internal/handlers/trip_handler.go#L36), call at [L85](backend/internal/handlers/trip_handler.go#L85) |
| Orchestrator: only on a cache miss in `destinations` | [`ResolveDestination` — trip_orchestrator.go#L298](backend/internal/services/trip_orchestrator.go#L298), call at [L319](backend/internal/services/trip_orchestrator.go#L319) |
| **Client: fetches the public API** | [`Geocode` — geoapify_client.go#L85](backend/internal/clients/geoapify_client.go#L85), URL at [L98](backend/internal/clients/geoapify_client.go#L98), request at [L100](backend/internal/clients/geoapify_client.go#L100) |
| Base URL constant | [geoapify_client.go#L27](backend/internal/clients/geoapify_client.go#L27) |

Without a key, the orchestrator uses Open-Meteo Geocoding instead (see 2.7).

### 2.2 Geoapify Places (hotels and activities)

Public URL: `https://api.geoapify.com/v2/places` · key `GEOAPIFY_API_KEY`

| Step | Code |
| --- | --- |
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) → [api.ts#L140](frontend/src/services/api.ts#L140) |
| Backend route / handler | [router.go#L44](backend/internal/handlers/router.go#L44) → [trip_handler.go#L85](backend/internal/handlers/trip_handler.go#L85) |
| Orchestrator, hotels (cache miss only) | [`hotelsFor` — trip_orchestrator.go#L363](backend/internal/services/trip_orchestrator.go#L363), call at [L393](backend/internal/services/trip_orchestrator.go#L393) |
| Orchestrator, activities (cache miss only) | [`activitiesFor` — trip_orchestrator.go#L483](backend/internal/services/trip_orchestrator.go#L483), call at [L511](backend/internal/services/trip_orchestrator.go#L511) |
| Client entry points | [`SearchHotels` — geoapify_client.go#L154](backend/internal/clients/geoapify_client.go#L154), [`SearchActivities` — L173](backend/internal/clients/geoapify_client.go#L173) |
| **Client: fetches the public API** (circle filter in `lon,lat` order) | [`searchPlaces` — geoapify_client.go#L181](backend/internal/clients/geoapify_client.go#L181), URL at [L197](backend/internal/clients/geoapify_client.go#L197), request at [L199](backend/internal/clients/geoapify_client.go#L199) |
| Results saved to SQLite (upsert on `source_api, external_id`) | [`upsertHotels` — trip_orchestrator.go#L424](backend/internal/services/trip_orchestrator.go#L424), [`upsertActivities` — L536](backend/internal/services/trip_orchestrator.go#L536) |

### 2.3 Geoapify Routing (hotel → activity distance and time)

Public URL: `https://api.geoapify.com/v1/routing` · key `GEOAPIFY_API_KEY`

| Step | Code |
| --- | --- |
| Frontend: user clicks **Calculate routes** | [TripPlanner.tsx#L61](frontend/src/components/explorer/TripPlanner.tsx#L61) |
| Frontend: `api.routes()` → `POST /api/routes` | [api.ts#L142](frontend/src/services/api.ts#L142) |
| Backend route | [router.go#L45](backend/internal/handlers/router.go#L45) |
| Handler | [`TripHandler.Routes` — trip_handler.go#L110](backend/internal/handlers/trip_handler.go#L110), call at [L138](backend/internal/handlers/trip_handler.go#L138) |
| Orchestrator: one call per activity | [`CalculateRoutes` — trip_orchestrator.go#L871](backend/internal/services/trip_orchestrator.go#L871), call at [L909](backend/internal/services/trip_orchestrator.go#L909) |
| Client entry point (with transit fallback) | [`Route` — geoapify_client.go#L261](backend/internal/clients/geoapify_client.go#L261) |
| **Client: fetches the public API** (waypoints in `lat,lon` order) | [`route` — geoapify_client.go#L282](backend/internal/clients/geoapify_client.go#L282), URL at [L292](backend/internal/clients/geoapify_client.go#L292), request at [L294](backend/internal/clients/geoapify_client.go#L294) |

### 2.4 Overpass API (OpenStreetMap hotels and points of interest)

Public URL: `https://overpass-api.de/api/interpreter` (and mirrors) · no key

| Step | Code |
| --- | --- |
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) → [api.ts#L140](frontend/src/services/api.ts#L140) |
| Backend route / handler | [router.go#L44](backend/internal/handlers/router.go#L44) → [trip_handler.go#L85](backend/internal/handlers/trip_handler.go#L85) |
| Orchestrator, hotels (cache miss only) | [trip_orchestrator.go#L387](backend/internal/services/trip_orchestrator.go#L387) |
| Orchestrator, activities (cache miss only) | [trip_orchestrator.go#L505](backend/internal/services/trip_orchestrator.go#L505) |
| Client entry points | [`FetchHotels` — overpass_client.go#L84](backend/internal/clients/overpass_client.go#L84), [`FetchActivities` — L97](backend/internal/clients/overpass_client.go#L97) |
| The Overpass QL query | [`buildAroundQuery` — overpass_client.go#L110](backend/internal/clients/overpass_client.go#L110) |
| Tries each server in turn | [`run` — overpass_client.go#L117](backend/internal/clients/overpass_client.go#L117) |
| **Client: fetches the public API** (POST) | [`attempt` — overpass_client.go#L136](backend/internal/clients/overpass_client.go#L136), request at [L141](backend/internal/clients/overpass_client.go#L141), sent at [L148](backend/internal/clients/overpass_client.go#L148) |
| List of server URLs | [config.go#L31](backend/internal/config/config.go#L31) |

### 2.5 Tavily Search (hotel websites and local events)

Public URL: `https://api.tavily.com/search` · key `TAVILY_API_KEY`

**Events of the travel month**

| Step | Code |
| --- | --- |
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) → [api.ts#L140](frontend/src/services/api.ts#L140) |
| Backend route / handler | [router.go#L44](backend/internal/handlers/router.go#L44) → [trip_handler.go#L85](backend/internal/handlers/trip_handler.go#L85) |
| Orchestrator (cache miss only) | [`eventsFor` — trip_orchestrator.go#L589](backend/internal/services/trip_orchestrator.go#L589), call at [L608](backend/internal/services/trip_orchestrator.go#L608) |
| Client entry point | [`SearchEvents` — tavily_client.go#L132](backend/internal/clients/tavily_client.go#L132) |
| If Tavily has no key or fails: the same events are looked up in Google News (2.11) | [`newsEventsFor` — trip_orchestrator.go#L649](backend/internal/services/trip_orchestrator.go#L649) |

**Official website of a hotel**

| Step | Code |
| --- | --- |
| Frontend: user clicks **Enrich info** (Trip Explorer) | [HotelList.tsx#L51](frontend/src/components/explorer/HotelList.tsx#L51) |
| Frontend: user clicks **Enrich** (Hotels Database) | [HotelsManager.tsx#L87](frontend/src/pages/HotelsManager.tsx#L87) |
| Frontend: `api.hotels.enrich()` → `POST /api/hotels/:id/enrich` | [api.ts#L156](frontend/src/services/api.ts#L156) |
| Backend route | [router.go#L55](backend/internal/handlers/router.go#L55) |
| Handler | [`HotelHandler.Enrich` — hotel_handler.go#L95](backend/internal/handlers/hotel_handler.go#L95), call at [L101](backend/internal/handlers/hotel_handler.go#L101) |
| Orchestrator (only if the hotel has no website yet) | [`EnrichHotel` — trip_orchestrator.go#L733](backend/internal/services/trip_orchestrator.go#L733), call at [L767](backend/internal/services/trip_orchestrator.go#L767) |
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
| Frontend: **Enrich info** / **Enrich** → `api.hotels.enrich()` | [HotelList.tsx#L51](frontend/src/components/explorer/HotelList.tsx#L51), [HotelsManager.tsx#L87](frontend/src/pages/HotelsManager.tsx#L87) → [api.ts#L156](frontend/src/services/api.ts#L156) |
| Backend route / handler | [router.go#L55](backend/internal/handlers/router.go#L55) → [hotel_handler.go#L101](backend/internal/handlers/hotel_handler.go#L101) |
| Orchestrator: right after Tavily | [trip_orchestrator.go#L787](backend/internal/services/trip_orchestrator.go#L787) |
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
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) → [api.ts#L140](frontend/src/services/api.ts#L140) |
| Backend route / handler | [router.go#L44](backend/internal/handlers/router.go#L44) → [trip_handler.go#L85](backend/internal/handlers/trip_handler.go#L85) |
| Orchestrator: weather, every search | [trip_orchestrator.go#L254](backend/internal/services/trip_orchestrator.go#L254) |
| Orchestrator: geocoding fallback (no Geoapify key) | [trip_orchestrator.go#L324](backend/internal/services/trip_orchestrator.go#L324), [L330](backend/internal/services/trip_orchestrator.go#L330) |
| Client: chooses forecast (≤ 16 days) or archive | [`TripWeather` — weather_client.go#L97](backend/internal/clients/weather_client.go#L97) |
| **Client: fetches the forecast** (daily + hourly) | [`forecast` — weather_client.go#L146](backend/internal/clients/weather_client.go#L146), request at [L157](backend/internal/clients/weather_client.go#L157) |
| **Client: fetches the archive** (historical average) | [`historicalAverage` — weather_client.go#L190](backend/internal/clients/weather_client.go#L190), request at [L207](backend/internal/clients/weather_client.go#L207) |
| **Client: fetches geocoding** | [`GeocodeCity` — weather_client.go#L337](backend/internal/clients/weather_client.go#L337), request at [L345](backend/internal/clients/weather_client.go#L345) |
| URL constants | [weather_client.go#L25](backend/internal/clients/weather_client.go#L25) |

### 2.8 TimeAPI.io (local time and time zone)

Public URL: `https://timeapi.io/api/v1/timezone/coordinate` · no key

| Step | Code |
| --- | --- |
| Frontend: **Search trip** → `api.searchTrip()` | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) → [api.ts#L140](frontend/src/services/api.ts#L140) |
| Backend route / handler | [router.go#L44](backend/internal/handlers/router.go#L44) → [trip_handler.go#L85](backend/internal/handlers/trip_handler.go#L85) |
| Orchestrator: every search | [trip_orchestrator.go#L245](backend/internal/services/trip_orchestrator.go#L245) |
| **Client: fetches the public API** | [`LocalTime` — time_client.go#L55](backend/internal/clients/time_client.go#L55), request at [L61](backend/internal/clients/time_client.go#L61) |
| Fallback through Open-Meteo if TimeAPI.io fails | [`localTimeFromOpenMeteo` — time_client.go#L100](backend/internal/clients/time_client.go#L100), request at [L109](backend/internal/clients/time_client.go#L109) |
| URL constant | [time_client.go#L21](backend/internal/clients/time_client.go#L21) |

### 2.9 AviationStack (flight status and flight search)

Public URL: `https://api.aviationstack.com/v1` · key `AVIATIONSTACK_API_KEY`

Flights do not depend on any other API, so the handler calls the client directly (no
orchestrator step).

| Step | Code |
| --- | --- |
| Frontend: **Check status**, by flight number / by airport | [FlightTracker.tsx#L115](frontend/src/pages/FlightTracker.tsx#L115) / [L116](frontend/src/pages/FlightTracker.tsx#L116) |
| Frontend: **Search** flights | [FlightTracker.tsx#L448](frontend/src/pages/FlightTracker.tsx#L448) |
| Frontend: `GET /api/flights/status` | [`statusByNumber` — api.ts#L175](frontend/src/services/api.ts#L175), [`statusByAirport` — L177](frontend/src/services/api.ts#L177) |
| Frontend: `GET /api/flights/search` | [`search` — api.ts#L179](frontend/src/services/api.ts#L179) |
| Backend routes | [router.go#L68](backend/internal/handlers/router.go#L68), [L69](backend/internal/handlers/router.go#L69) |
| Handler: status | [`FlightHandler.Status` — flight_handler.go#L24](backend/internal/handlers/flight_handler.go#L24), calls at [L35](backend/internal/handlers/flight_handler.go#L35) and [L52](backend/internal/handlers/flight_handler.go#L52) |
| Handler: search (dates validated first) | [`FlightHandler.Search` — flight_handler.go#L66](backend/internal/handlers/flight_handler.go#L66), call at [L95](backend/internal/handlers/flight_handler.go#L95) |
| Client entry points | [`StatusByFlightNumber` — flight_client.go#L320](backend/internal/clients/flight_client.go#L320), [`StatusByAirport` — L370](backend/internal/clients/flight_client.go#L370), [`SearchFlights` — L518](backend/internal/clients/flight_client.go#L518) |
| Endpoints used | `/flights` at [L340](backend/internal/clients/flight_client.go#L340), [L385](backend/internal/clients/flight_client.go#L385), [L601](backend/internal/clients/flight_client.go#L601); `/flightsFuture` at [L662](backend/internal/clients/flight_client.go#L662) |
| **Client: fetches the public API** | [`aviationGet` — flight_client.go#L235](backend/internal/clients/flight_client.go#L235), request at [L242](backend/internal/clients/flight_client.go#L242), sent at [L246](backend/internal/clients/flight_client.go#L246) |
| Base URL | [config.go#L63](backend/internal/config/config.go#L63) |

### 2.10 OpenSky Network (live flight position, fallback)

Public URL: `https://opensky-network.org/api/states/all` · no key

Used by flight-number status when AviationStack has no key or fails.

| Step | Code |
| --- | --- |
| Frontend: **Check status** by flight number | [FlightTracker.tsx#L115](frontend/src/pages/FlightTracker.tsx#L115) → [api.ts#L175](frontend/src/services/api.ts#L175) |
| Backend route / handler | [router.go#L68](backend/internal/handlers/router.go#L68) → [flight_handler.go#L35](backend/internal/handlers/flight_handler.go#L35) |
| Falls back from AviationStack | [`StatusByFlightNumber` — flight_client.go#L320](backend/internal/clients/flight_client.go#L320) |
| Converts `AF1234` into the callsign `AFR1234` | [`callsignFor` — flight_client.go#L414](backend/internal/clients/flight_client.go#L414) |
| **Client: fetches the public API** | [`openSkyStatus` — flight_client.go#L436](backend/internal/clients/flight_client.go#L436), request at [L442](backend/internal/clients/flight_client.go#L442), sent at [L446](backend/internal/clients/flight_client.go#L446) |
| URL constant | [flight_client.go#L38](backend/internal/clients/flight_client.go#L38) |

### Strategic watch (Veille tab): 2.11 to 2.14

These four sources need **no key and no account**. They are not called by a user's click
on a travel page: the backend runs the watch **every hour** on its own, and again when the
user clicks **Check now** in the Veille tab. The tab itself only reads SQLite.

| Step | Code |
| --- | --- |
| Clients created (no key) | [main.go#L46](backend/main.go#L46) |
| Hourly schedule started | [main.go#L61](backend/main.go#L61) → [`StartSchedule` — veille_service.go#L132](backend/internal/services/veille_service.go#L132) |
| Frontend: user clicks **Check now** | [Veille.tsx#L68](frontend/src/pages/Veille.tsx#L68) → [`api.veille.refresh` L189](frontend/src/services/api.ts#L189) |
| Backend route / handler | [router.go#L73](backend/internal/handlers/router.go#L73) → [`VeilleHandler.Refresh` — veille_handler.go#L33](backend/internal/handlers/veille_handler.go#L33) |
| One run: pages, feeds and rate in parallel | [`Run` — veille_service.go#L105](backend/internal/services/veille_service.go#L105) |
| The watched pages and the news queries | [veille_sources.go#L16](backend/internal/services/veille_sources.go#L16), [L41](backend/internal/services/veille_sources.go#L41) |
| Editorial filter (publishers, travel + Algeria, 90 days) | [`SelectNews` — veille_filters.go#L71](backend/internal/services/veille_filters.go#L71) |
| Frontend: the tab reads the last results | [Veille.tsx#L44](frontend/src/pages/Veille.tsx#L44) → [`api.veille.report` L187](frontend/src/services/api.ts#L187) → [`Report` — veille_service.go#L416](backend/internal/services/veille_service.go#L416) |

### 2.11 Google News RSS (tourism news, and events without Tavily)

Public URL: `https://news.google.com/rss/search` · no key

| Step | Code |
| --- | --- |
| Watch: one query per feed | [`collectFeeds` — veille_service.go#L251](backend/internal/services/veille_service.go#L251), call at [L261](backend/internal/services/veille_service.go#L261) |
| Trip search: events when Tavily has no key or fails | [`newsEventsFor` — trip_orchestrator.go#L649](backend/internal/services/trip_orchestrator.go#L649), call at [L652](backend/internal/services/trip_orchestrator.go#L652) |
| **Client: fetches the public API** | [`Search` — news_client.go#L64](backend/internal/clients/news_client.go#L64), sent at [L72](backend/internal/clients/news_client.go#L72) |
| RSS parsing | [`ParseNewsRSS` — news_client.go#L85](backend/internal/clients/news_client.go#L85) |

### 2.12 Mastodon (public posts)

Public URL: `https://mastodon.social/api/v1/timelines/tag/<hashtag>` · no key

| Step | Code |
| --- | --- |
| Watch: one call per hashtag | [veille_service.go#L281](backend/internal/services/veille_service.go#L281) |
| Hashtags | [veille_sources.go#L49](backend/internal/services/veille_sources.go#L49) |
| **Client: fetches the public API** | [`TagTimeline` — mastodon_client.go#L59](backend/internal/clients/mastodon_client.go#L59), sent at [L62](backend/internal/clients/mastodon_client.go#L62) |
| Topic filter (travel words, no politics or music) | [`SocialRelevant` — veille_filters.go#L99](backend/internal/services/veille_filters.go#L99) |

### 2.13 Bank of Algeria (EUR → DZD exchange rate)

Public page: `https://www.bank-of-algeria.dz/taux-de-change-journalier/` · no key (HTML read with goquery)

| Step | Code |
| --- | --- |
| Watch: read and checked (date, ±20 %) | [`refreshRate` — veille_service.go#L341](backend/internal/services/veille_service.go#L341), call at [L347](backend/internal/services/veille_service.go#L347) |
| **Client: fetches the page** | [`EURRate` — exchange_client.go#L51](backend/internal/clients/exchange_client.go#L51), sent at [L57](backend/internal/clients/exchange_client.go#L57) |
| Table parsing (the cell after "EUR") | [`ParseEURRate` — exchange_client.go#L77](backend/internal/clients/exchange_client.go#L77) |
| Frontend: prices shown in DZD | [`useEurDzdRate` — DzdPrice.tsx#L15](frontend/src/components/DzdPrice.tsx#L15) → [`api.rate` L193](frontend/src/services/api.ts#L193) → [router.go#L75](backend/internal/handlers/router.go#L75) |

### 2.14 Page watcher (agencies, competitors, official pages)

Each watched page is downloaded; the SHA-256 of its visible text is compared with the one
of the previous check. No API, no key.

| Step | Code |
| --- | --- |
| Watch: up to 4 pages at once | [`checkPages` — veille_service.go#L163](backend/internal/services/veille_service.go#L163), call at [L179](backend/internal/services/veille_service.go#L179) |
| New / unchanged / changed / error | [`recordPage` — veille_service.go#L201](backend/internal/services/veille_service.go#L201) |
| **Client: fetches the page** | [`Fingerprint` — pagewatch_client.go#L47](backend/internal/clients/pagewatch_client.go#L47), sent at [L59](backend/internal/clients/pagewatch_client.go#L59) |
| Text kept for the fingerprint | [`VisibleText` — pagewatch_client.go#L85](backend/internal/clients/pagewatch_client.go#L85) |
| CSV export | [`WriteCSV` — veille_service.go#L496](backend/internal/services/veille_service.go#L496) |

---

## 3. Summary: one table

| Public API | Fetched in (backend) | Triggered by (orchestrator / handler) | Asked for by (frontend) |
| --- | --- | --- | --- |
| Geoapify Geocoding | [geoapify_client.go#L100](backend/internal/clients/geoapify_client.go#L100) | [trip_orchestrator.go#L319](backend/internal/services/trip_orchestrator.go#L319) | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| Geoapify Places | [geoapify_client.go#L199](backend/internal/clients/geoapify_client.go#L199) | [trip_orchestrator.go#L393](backend/internal/services/trip_orchestrator.go#L393), [L511](backend/internal/services/trip_orchestrator.go#L511) | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| Geoapify Routing | [geoapify_client.go#L294](backend/internal/clients/geoapify_client.go#L294) | [trip_orchestrator.go#L909](backend/internal/services/trip_orchestrator.go#L909) | [TripPlanner.tsx#L61](frontend/src/components/explorer/TripPlanner.tsx#L61) |
| Overpass | [overpass_client.go#L148](backend/internal/clients/overpass_client.go#L148) | [trip_orchestrator.go#L387](backend/internal/services/trip_orchestrator.go#L387), [L505](backend/internal/services/trip_orchestrator.go#L505) | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| Tavily (events) | [tavily_client.go#L92](backend/internal/clients/tavily_client.go#L92) | [trip_orchestrator.go#L608](backend/internal/services/trip_orchestrator.go#L608) | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| Tavily (hotel website) | [tavily_client.go#L92](backend/internal/clients/tavily_client.go#L92) | [trip_orchestrator.go#L767](backend/internal/services/trip_orchestrator.go#L767) | [HotelList.tsx#L51](frontend/src/components/explorer/HotelList.tsx#L51), [HotelsManager.tsx#L87](frontend/src/pages/HotelsManager.tsx#L87) |
| Scraper | [scraper_client.go#L120](backend/internal/clients/scraper_client.go#L120) | [trip_orchestrator.go#L787](backend/internal/services/trip_orchestrator.go#L787) | [HotelList.tsx#L51](frontend/src/components/explorer/HotelList.tsx#L51), [HotelsManager.tsx#L87](frontend/src/pages/HotelsManager.tsx#L87) |
| Open-Meteo Forecast | [weather_client.go#L157](backend/internal/clients/weather_client.go#L157) | [trip_orchestrator.go#L254](backend/internal/services/trip_orchestrator.go#L254) | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| Open-Meteo Archive | [weather_client.go#L207](backend/internal/clients/weather_client.go#L207) | [trip_orchestrator.go#L254](backend/internal/services/trip_orchestrator.go#L254) | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| Open-Meteo Geocoding | [weather_client.go#L345](backend/internal/clients/weather_client.go#L345) | [trip_orchestrator.go#L324](backend/internal/services/trip_orchestrator.go#L324) | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| TimeAPI.io | [time_client.go#L61](backend/internal/clients/time_client.go#L61) | [trip_orchestrator.go#L245](backend/internal/services/trip_orchestrator.go#L245) | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| AviationStack | [flight_client.go#L246](backend/internal/clients/flight_client.go#L246) | [flight_handler.go#L35](backend/internal/handlers/flight_handler.go#L35), [L52](backend/internal/handlers/flight_handler.go#L52), [L95](backend/internal/handlers/flight_handler.go#L95) | [FlightTracker.tsx#L115](frontend/src/pages/FlightTracker.tsx#L115), [L448](frontend/src/pages/FlightTracker.tsx#L448) |
| OpenSky | [flight_client.go#L446](backend/internal/clients/flight_client.go#L446) | [flight_handler.go#L35](backend/internal/handlers/flight_handler.go#L35) | [FlightTracker.tsx#L115](frontend/src/pages/FlightTracker.tsx#L115) |
| Google News RSS | [news_client.go#L72](backend/internal/clients/news_client.go#L72) | [veille_service.go#L261](backend/internal/services/veille_service.go#L261), [trip_orchestrator.go#L652](backend/internal/services/trip_orchestrator.go#L652) | [Veille.tsx#L68](frontend/src/pages/Veille.tsx#L68), [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| Mastodon | [mastodon_client.go#L62](backend/internal/clients/mastodon_client.go#L62) | [veille_service.go#L281](backend/internal/services/veille_service.go#L281) | [Veille.tsx#L68](frontend/src/pages/Veille.tsx#L68) |
| Bank of Algeria | [exchange_client.go#L57](backend/internal/clients/exchange_client.go#L57) | [veille_service.go#L347](backend/internal/services/veille_service.go#L347) | [Veille.tsx#L68](frontend/src/pages/Veille.tsx#L68) |
| Page watcher | [pagewatch_client.go#L59](backend/internal/clients/pagewatch_client.go#L59) | [veille_service.go#L179](backend/internal/services/veille_service.go#L179) | [Veille.tsx#L68](frontend/src/pages/Veille.tsx#L68) |

---

## 4. Our own REST API (backend ↔ frontend)

Every endpoint the frontend calls. The endpoints not listed in section 2 only read or
write SQLite; they call no public API.

| Endpoint | Backend route | Frontend function | Used in |
| --- | --- | --- | --- |
| `GET /api/trips/search` | [router.go#L44](backend/internal/handlers/router.go#L44) | [`api.searchTrip` L140](frontend/src/services/api.ts#L140) | [TripExplorer.tsx#L42](frontend/src/pages/TripExplorer.tsx#L42) |
| `POST /api/routes` | [router.go#L45](backend/internal/handlers/router.go#L45) | [`api.routes` L142](frontend/src/services/api.ts#L142) | [TripPlanner.tsx#L61](frontend/src/components/explorer/TripPlanner.tsx#L61) |
| `GET /api/destinations` | [router.go#L46](backend/internal/handlers/router.go#L46) | [`api.destinations` L145](frontend/src/services/api.ts#L145) | [HotelsManager.tsx#L63](frontend/src/pages/HotelsManager.tsx#L63) |
| `GET /api/activities` | [router.go#L47](backend/internal/handlers/router.go#L47) | [`api.activities` L147](frontend/src/services/api.ts#L147) | [MyBookings.tsx#L353](frontend/src/pages/MyBookings.tsx#L353) |
| `GET /api/hotels` | [router.go#L50](backend/internal/handlers/router.go#L50) | [`api.hotels.list` L151](frontend/src/services/api.ts#L151) | [HotelsManager.tsx#L58](frontend/src/pages/HotelsManager.tsx#L58) |
| `POST /api/hotels` | [router.go#L51](backend/internal/handlers/router.go#L51) | [`api.hotels.create` L153](frontend/src/services/api.ts#L153) | [HotelsManager.tsx#L441](frontend/src/pages/HotelsManager.tsx#L441) |
| `PUT /api/hotels/:id` | [router.go#L53](backend/internal/handlers/router.go#L53) | [`api.hotels.update` L154](frontend/src/services/api.ts#L154) | [HotelsManager.tsx#L442](frontend/src/pages/HotelsManager.tsx#L442) |
| `DELETE /api/hotels/:id` | [router.go#L54](backend/internal/handlers/router.go#L54) | [`api.hotels.remove` L155](frontend/src/services/api.ts#L155) | [HotelsManager.tsx#L101](frontend/src/pages/HotelsManager.tsx#L101) |
| `POST /api/hotels/:id/enrich` | [router.go#L55](backend/internal/handlers/router.go#L55) | [`api.hotels.enrich` L156](frontend/src/services/api.ts#L156) | [HotelList.tsx#L51](frontend/src/components/explorer/HotelList.tsx#L51), [HotelsManager.tsx#L87](frontend/src/pages/HotelsManager.tsx#L87) |
| `GET /api/bookings` | [router.go#L58](backend/internal/handlers/router.go#L58) | [`api.bookings.list` L162](frontend/src/services/api.ts#L162) | [MyBookings.tsx#L52](frontend/src/pages/MyBookings.tsx#L52) |
| `POST /api/bookings` | [router.go#L59](backend/internal/handlers/router.go#L59) | [`api.bookings.create` L163](frontend/src/services/api.ts#L163) | [BookHotelModal.tsx#L109](frontend/src/components/explorer/BookHotelModal.tsx#L109) |
| `PUT /api/bookings/:id` | [router.go#L61](backend/internal/handlers/router.go#L61) | [`api.bookings.update` L164](frontend/src/services/api.ts#L164) | [MyBookings.tsx#L557](frontend/src/pages/MyBookings.tsx#L557), [FlightTracker.tsx#L700](frontend/src/pages/FlightTracker.tsx#L700) |
| `DELETE /api/bookings/:id` | [router.go#L62](backend/internal/handlers/router.go#L62) | [`api.bookings.remove` L166](frontend/src/services/api.ts#L166) | [MyBookings.tsx#L204](frontend/src/pages/MyBookings.tsx#L204) |
| `POST /api/bookings/:id/cancel` | [router.go#L63](backend/internal/handlers/router.go#L63) | [`api.bookings.cancel` L165](frontend/src/services/api.ts#L165) | [MyBookings.tsx#L194](frontend/src/pages/MyBookings.tsx#L194) |
| `POST /api/bookings/:id/activities` | [router.go#L64](backend/internal/handlers/router.go#L64) | [`api.bookings.addActivity` L167](frontend/src/services/api.ts#L167) | [MyBookings.tsx#L393](frontend/src/pages/MyBookings.tsx#L393) |
| `DELETE /api/bookings/:id/activities/:activityId` | [router.go#L65](backend/internal/handlers/router.go#L65) | [`api.bookings.removeActivity` L169](frontend/src/services/api.ts#L169) | [MyBookings.tsx#L300](frontend/src/pages/MyBookings.tsx#L300) |
| `GET /api/flights/status` | [router.go#L68](backend/internal/handlers/router.go#L68) | [`api.flights.statusByNumber` L175](frontend/src/services/api.ts#L175), [`statusByAirport` L177](frontend/src/services/api.ts#L177) | [FlightTracker.tsx#L115](frontend/src/pages/FlightTracker.tsx#L115) |
| `GET /api/flights/search` | [router.go#L69](backend/internal/handlers/router.go#L69) | [`api.flights.search` L179](frontend/src/services/api.ts#L179) | [FlightTracker.tsx#L448](frontend/src/pages/FlightTracker.tsx#L448) |
| `GET /api/logs` | [router.go#L78](backend/internal/handlers/router.go#L78) | [`api.logs.list` L197](frontend/src/services/api.ts#L197) | [ApiInspector.tsx#L83](frontend/src/pages/ApiInspector.tsx#L83) |
| `DELETE /api/logs` | [router.go#L79](backend/internal/handlers/router.go#L79) | [`api.logs.clear` L198](frontend/src/services/api.ts#L198) | [ApiInspector.tsx#L107](frontend/src/pages/ApiInspector.tsx#L107) |
| `GET /api/meta/apis` | [router.go#L80](backend/internal/handlers/router.go#L80) | [`api.catalog` L200](frontend/src/services/api.ts#L200) | [ApiInspector.tsx#L95](frontend/src/pages/ApiInspector.tsx#L95) |
| `GET /api/veille` | [router.go#L72](backend/internal/handlers/router.go#L72) | [`api.veille.report` L187](frontend/src/services/api.ts#L187) | [Veille.tsx#L44](frontend/src/pages/Veille.tsx#L44) |
| `POST /api/veille/refresh` | [router.go#L73](backend/internal/handlers/router.go#L73) | [`api.veille.refresh` L189](frontend/src/services/api.ts#L189) | [Veille.tsx#L68](frontend/src/pages/Veille.tsx#L68) |
| `GET /api/veille/export.csv` | [router.go#L74](backend/internal/handlers/router.go#L74) | [`api.veille.exportUrl` L191](frontend/src/services/api.ts#L191) | [Veille.tsx#L96](frontend/src/pages/Veille.tsx#L96) |
| `GET /api/rates/eur-dzd` | [router.go#L75](backend/internal/handlers/router.go#L75) | [`api.rate` L193](frontend/src/services/api.ts#L193) | [DzdPrice.tsx#L19](frontend/src/components/DzdPrice.tsx#L19) |

For the inputs each public API receives and how each answer is parsed, see
[API_MAP.md](API_MAP.md).
