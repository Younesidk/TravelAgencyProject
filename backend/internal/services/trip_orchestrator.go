package services

// =============================================================================
// TRIP ORCHESTRATOR: the link between the APIs
// =============================================================================
//
// No single "travel API" is used. Each domain has its own client in
// internal/clients, and this file decides WHEN each one is called and HOW the
// output of one becomes the input of the next. SQLite sits in the middle:
// API results are written to it, and the frontend is always served from it.
//
// -----------------------------------------------------------------------------
// WHEN is each API called?
// -----------------------------------------------------------------------------
//
//  A. On SEARCH (Trip Explorer, "Search" button)          -> SearchTrip
//
//     1. Geocoding (Geoapify, or Open-Meteo Geocoding when there is no key)
//          only on a CACHE MISS: the city is not yet in `destinations`.
//     2. TimeAPI.io           every search (the current time cannot be cached)
//     3. Open-Meteo Forecast  every search, when the trip starts within 16 days
//        Open-Meteo Archive   every search, when the trip starts later
//     4. Overpass + Geoapify Places (hotels)
//          only on a CACHE MISS: no fresh sync record for
//          (destination, radius, min_stars). Otherwise `hotels` is read.
//     5. Overpass + Geoapify Places (activities of the chosen category)
//          only on a CACHE MISS for (destination, category, radius).
//     6. Tavily (events of the travel month)
//          only on a CACHE MISS for (destination, month).
//
//     Steps 2 to 6 run in parallel: they all depend on step 1 only.
//     "Refresh from APIs" in the UI forces a miss for steps 1, 4, 5 and 6.
//
//  B. ON DEMAND (button click)
//
//     "Enrich info" on a hotel                             -> EnrichHotel
//        Tavily   only if the hotel has no website yet
//        Scraper  always, unless the hotel was enriched recently (cache hit)
//     "Calculate routes"                                   -> CalculateRoutes
//        Geoapify Routing, one call per selected activity
//     Flights tab                                          -> clients.FlightClient
//        AviationStack / OpenSky, called from the flight handler; flights do
//        not depend on any other API so they need no orchestration.
//
// -----------------------------------------------------------------------------
// HOW does data flow between the APIs?
// -----------------------------------------------------------------------------
//
//   city name (user input)
//        |
//        v
//   [Geoapify Geocoding] ---> destinations(lat, lon, country, timezone)
//        |
//        |  lat/lon                      radius, category, min_stars (user input)
//        +----------> [Overpass]         ---+
//        +----------> [Geoapify Places]  ---+--> de-duplicated --> UPSERT hotels / activities
//        |                                        on (source_api, external_id)
//        +----------> [Open-Meteo]   + trip dates --> weather report
//        +----------> [TimeAPI.io]                --> local time; timezone saved on the destination
//        |
//        |  city + country + travel month
//        +----------> [Tavily events] --> UPSERT activities (category "event")
//
//   hotels.name + destination.name          (rows produced by Overpass / Geoapify)
//        |
//        v
//   [Tavily: find official website] --> hotels.website
//        |
//        v
//   [Scraper: read that website]    --> hotels.email / phone / description / image_url / enriched_at
//
//   hotels.lat/lon + activities.lat/lon     (rows produced by Overpass / Geoapify)
//        |
//        v
//   [Geoapify Routing] + travel mode --> distance and duration
//
// Every real call is recorded in `api_call_logs` by the clients (through
// APILogger), and every avoided call is recorded here with cache_hit = true.
// =============================================================================

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"travelagency/internal/clients"
	"travelagency/internal/messages"
	"travelagency/internal/models"
)

const (
	// DefaultRadiusM is the search radius used when the user gives none.
	DefaultRadiusM = 5000
	// MinRadiusM and MaxRadiusM bound the search radius.
	MinRadiusM = 500
	MaxRadiusM = 30000

	maxHotelsReturned     = 80
	maxActivitiesReturned = 80
	// A hotel enriched less than this long ago is not scraped again.
	enrichmentTTL = 7 * 24 * time.Hour
	// Two places with the same name closer than this are the same place.
	duplicateDistanceM = 150

	// Overpass runs on shared public servers that are often slow or busy. One
	// lookup (every mirror included) gets a time budget, so a search never
	// waits on it for long. When Geoapify Places can answer in its place the
	// budget is short; when Overpass is the only provider it gets more time.
	overpassBudgetWithBackup = 5 * time.Second
	overpassBudgetAlone      = 25 * time.Second
)

// Values of the served_from field.
const (
	ServedFromCache = "sqlite_cache"
	ServedFromLive  = "live_api"
)

// TripOrchestrator coordinates the API clients and the SQLite cache.
type TripOrchestrator struct {
	db       *gorm.DB
	log      *APILogger
	cacheTTL time.Duration

	geoapify *clients.GeoapifyClient
	overpass *clients.OverpassClient
	tavily   *clients.TavilyClient
	scraper  *clients.ScraperClient
	weather  *clients.WeatherClient
	timeAPI  *clients.TimeClient
}

// NewTripOrchestrator wires the orchestrator.
func NewTripOrchestrator(
	db *gorm.DB, log *APILogger, cacheTTL time.Duration,
	geoapify *clients.GeoapifyClient, overpass *clients.OverpassClient, tavily *clients.TavilyClient,
	scraper *clients.ScraperClient, weather *clients.WeatherClient, timeAPI *clients.TimeClient,
) *TripOrchestrator {
	return &TripOrchestrator{
		db: db, log: log, cacheTTL: cacheTTL,
		geoapify: geoapify, overpass: overpass, tavily: tavily,
		scraper: scraper, weather: weather, timeAPI: timeAPI,
	}
}

// SearchParams are the validated inputs of a trip search.
type SearchParams struct {
	Destination  string
	CheckIn      time.Time
	CheckOut     time.Time
	Today        time.Time
	RadiusM      int
	Category     string
	MinStars     int
	ForceRefresh bool
}

// HotelView is a hotel row plus per-search information.
type HotelView struct {
	models.Hotel
	DistanceM  *float64 `json:"distance_m"` // from the city centre; null when the hotel has no coordinates
	ServedFrom string   `json:"served_from"`
}

// ActivityView is an activity row plus per-search information.
type ActivityView struct {
	models.Activity
	DistanceM  *float64 `json:"distance_m"`
	ServedFrom string   `json:"served_from"`
}

// CacheFlags tells, for each data set, whether it came from SQLite without
// any API call.
type CacheFlags struct {
	Destination bool `json:"destination"`
	Hotels      bool `json:"hotels"`
	Activities  bool `json:"activities"`
	Events      bool `json:"events"`
}

// TripResult is the answer to a trip search.
type TripResult struct {
	Destination *models.Destination    `json:"destination"`
	LocalTime   *clients.LocalTime     `json:"local_time"`
	Weather     *clients.WeatherReport `json:"weather"`
	Hotels      []HotelView            `json:"hotels"`
	Activities  []ActivityView         `json:"activities"`
	Events      []ActivityView         `json:"events"`
	Cache       CacheFlags             `json:"cache"`
	Notices     []messages.Message     `json:"notices"`
}

// SearchTrip runs flow A described at the top of this file.
func (o *TripOrchestrator) SearchTrip(ctx context.Context, p SearchParams) (*TripResult, error) {
	// Step 1: everything else needs the coordinates, so this runs first.
	dest, destCached, destNotice, err := o.ResolveDestination(ctx, p.Destination, p.ForceRefresh)
	if err != nil {
		return nil, err
	}

	result := &TripResult{
		Destination: dest,
		Hotels:      []HotelView{},
		Activities:  []ActivityView{},
		Events:      []ActivityView{},
		Cache:       CacheFlags{Destination: destCached},
		Notices:     []messages.Message{},
	}
	if destNotice != nil {
		result.Notices = append(result.Notices, *destNotice)
	}

	// Steps 2 to 6 only depend on the destination: run them side by side.
	// Each goroutine writes its own fields of result; notices share a mutex.
	var (
		wg sync.WaitGroup
		mu sync.Mutex
	)
	addNotices := func(notices ...messages.Message) {
		mu.Lock()
		defer mu.Unlock()
		result.Notices = append(result.Notices, notices...)
	}
	run := func(step func()) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			step()
		}()
	}

	run(func() { // Step 2: local time <- destination lat/lon
		local, err := o.timeAPI.LocalTime(ctx, dest.Lat, dest.Lon)
		if err != nil {
			addNotices(messages.New("time.unavailable", "Local time unavailable: "+err.Error(), "error", err.Error()))
			return
		}
		result.LocalTime = local
	})

	run(func() { // Step 3: weather <- destination lat/lon + trip dates
		report, err := o.weather.TripWeather(ctx, dest.Lat, dest.Lon, p.CheckIn, p.CheckOut, p.Today)
		if err != nil {
			addNotices(messages.New("weather.unavailable", "Weather unavailable: "+err.Error(), "error", err.Error()))
			return
		}
		result.Weather = report
	})

	run(func() { // Step 4: hotels <- destination lat/lon + radius + min_stars
		hotels, cached, notices := o.hotelsFor(ctx, dest, p.RadiusM, p.MinStars, p.ForceRefresh)
		result.Hotels, result.Cache.Hotels = hotels, cached
		addNotices(notices...)
	})

	run(func() { // Step 5: activities <- destination lat/lon + radius + category
		activities, cached, notices := o.activitiesFor(ctx, dest, p.RadiusM, p.Category, p.ForceRefresh)
		result.Activities, result.Cache.Activities = activities, cached
		addNotices(notices...)
	})

	run(func() { // Step 6: events <- destination name + country + travel month
		events, cached, notices := o.eventsFor(ctx, dest, p.CheckIn, p.ForceRefresh)
		result.Events, result.Cache.Events = events, cached
		addNotices(notices...)
	})

	wg.Wait()

	// TimeAPI.io output feeds the destination row: keep the time zone name.
	if result.LocalTime != nil && result.LocalTime.Timezone != "" && dest.Timezone != result.LocalTime.Timezone {
		dest.Timezone = result.LocalTime.Timezone
		o.db.Model(dest).Update("timezone", dest.Timezone)
	}

	sort.SliceStable(result.Notices, func(i, j int) bool { return result.Notices[i].Code < result.Notices[j].Code })
	return result, nil
}

// =============================================================================
// Step 1: destination (cache-aside on `destinations`)
// =============================================================================

// ResolveDestination returns the destination row for a city name, calling a
// geocoding API only when the city is not in SQLite yet (or when force is set).
func (o *TripOrchestrator) ResolveDestination(ctx context.Context, query string, force bool) (dest *models.Destination, cached bool, notice *messages.Message, err error) {
	key := normalizeKey(query)

	var existing models.Destination
	lookup := o.db.Where("search_key = ? OR name_key = ?", key, key).First(&existing)
	switch {
	case lookup.Error == nil && !force:
		api, file := "Geoapify Geocoding", "geoapify_client.go"
		if existing.SourceAPI == "open-meteo" {
			api, file = "Open-Meteo Geocoding", "weather_client.go"
		}
		o.log.RecordCacheHit(ctx, api, file, "destinations", fmt.Sprintf("text=%q", query))
		return &existing, true, nil, nil
	case lookup.Error != nil && !errors.Is(lookup.Error, gorm.ErrRecordNotFound):
		return nil, false, nil, fmt.Errorf("read destinations: %w", lookup.Error)
	}

	// Cache miss: geocode. Geoapify is preferred; Open-Meteo Geocoding keeps
	// the application usable when no Geoapify key is configured.
	var geo *clients.GeocodeResult
	if o.geoapify.Configured() {
		geo, err = o.geoapify.Geocode(ctx, query)
		if err != nil && !errors.Is(err, clients.ErrNoMatch) {
			m := messages.New("geocoding.geoapify_failed",
				"Geoapify Geocoding failed ("+err.Error()+"); Open-Meteo Geocoding was used instead.", "error", err.Error())
			notice = &m
			geo, err = o.weather.GeocodeCity(ctx, query)
		}
	} else {
		m := messages.New("geocoding.no_geoapify_key",
			"GEOAPIFY_API_KEY is not set: the city was located with Open-Meteo Geocoding instead of Geoapify.")
		notice = &m
		geo, err = o.weather.GeocodeCity(ctx, query)
	}
	if err != nil {
		return nil, false, nil, err
	}

	// The same city can be reached by different spellings ("paris",
	// "Paris, France"): reuse the row with the same name and country.
	var row models.Destination
	find := o.db.Where("name = ? AND country = ?", geo.Name, geo.Country).First(&row)
	if find.Error != nil && !errors.Is(find.Error, gorm.ErrRecordNotFound) {
		return nil, false, nil, fmt.Errorf("read destinations: %w", find.Error)
	}
	row.Name, row.Country = geo.Name, geo.Country
	row.NameKey = normalizeKey(geo.Name)
	row.Lat, row.Lon = geo.Lat, geo.Lon
	row.SourceAPI = geo.Source
	if geo.Timezone != "" {
		row.Timezone = geo.Timezone
	}
	if row.SearchKey == "" {
		row.SearchKey = key
	}
	if err := o.db.Save(&row).Error; err != nil {
		return nil, false, nil, fmt.Errorf("save destination: %w", err)
	}
	return &row, false, notice, nil
}

// =============================================================================
// Step 4: hotels (cache-aside on `hotels`)
// =============================================================================

func (o *TripOrchestrator) hotelsFor(ctx context.Context, dest *models.Destination, radiusM, minStars int, force bool) ([]HotelView, bool, []messages.Message) {
	cacheKey := fmt.Sprintf("hotels|dest=%d|radius=%d|min_stars=%d", dest.ID, radiusM, minStars)
	params := fmt.Sprintf("destination=%s radius=%dm min_stars=%d", dest.Name, radiusM, minStars)

	// CACHE HIT: SQLite has a fresh copy of exactly this query.
	if !force && o.isFresh(cacheKey) {
		o.log.RecordCacheHit(ctx, "Overpass API", "overpass_client.go", "hotels", params)
		if o.geoapify.Configured() {
			o.log.RecordCacheHit(ctx, "Geoapify Places", "geoapify_client.go", "hotels", params)
		}
		return o.loadHotels(dest, radiusM, minStars, ServedFromCache), true, nil
	}

	// CACHE MISS: ask both providers at the same time.
	var (
		wg                      sync.WaitGroup
		fromOverpass, fromGeo   []clients.POI
		errOverpass, errGeoapfy error
	)
	wg.Add(1)
	go func() {
		defer wg.Done()
		overpassCtx, cancel := o.overpassContext(ctx)
		defer cancel()
		fromOverpass, errOverpass = o.overpass.FetchHotels(overpassCtx, dest.Lat, dest.Lon, radiusM, minStars)
	}()
	if o.geoapify.Configured() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			fromGeo, errGeoapfy = o.geoapify.SearchHotels(ctx, dest.Lat, dest.Lon, radiusM, minStars)
		}()
	}
	wg.Wait()

	notices := providerNotices("hotels", "", o.geoapify.Configured(), true, errOverpass, errGeoapfy)
	atLeastOneAnswered := errOverpass == nil || (o.geoapify.Configured() && errGeoapfy == nil)

	if atLeastOneAnswered {
		pois := mergePOIs(fromOverpass, fromGeo)
		if err := o.upsertHotels(dest.ID, pois); err != nil {
			notices = append(notices, messages.New("db.save_failed", "Hotels could not be saved to SQLite: "+err.Error(), "kind", "hotels", "error", err.Error()))
		} else {
			o.markSynced(cacheKey, dest, len(pois))
		}
		return o.loadHotels(dest, radiusM, minStars, ServedFromLive), false, notices
	}

	// Every provider failed: serve what SQLite already has, even if old.
	stale := o.loadHotels(dest, radiusM, minStars, ServedFromCache)
	if len(stale) > 0 {
		notices = append(notices, messages.New("places.stale", "Showing hotels saved earlier in SQLite because no provider answered.", "kind", "hotels"))
	}
	return stale, len(stale) > 0, notices
}

// upsertHotels inserts new hotels and refreshes existing ones. The conflict
// target is the unique composite key (source_api, external_id): fetching the
// same hotel again updates its row instead of creating a duplicate. Fields
// the agency edits (price, stars, contact details, enrichment) are not
// overwritten.
func (o *TripOrchestrator) upsertHotels(destinationID uint, pois []clients.POI) error {
	if len(pois) == 0 {
		return nil
	}
	rows := make([]models.Hotel, 0, len(pois))
	for _, p := range pois {
		rows = append(rows, models.Hotel{
			ExternalID:    p.ExternalID,
			SourceAPI:     p.SourceAPI,
			DestinationID: destinationID,
			Name:          truncate(p.Name, 200),
			Address:       truncate(p.Address, 300),
			Lat:           p.Lat,
			Lon:           p.Lon,
			Stars:         p.Stars,
			PricePerNight: AgencyRateForStars(p.Stars),
			Website:       truncate(p.Website, 400),
			Phone:         truncate(p.Phone, 60),
			Email:         truncate(p.Email, 160),
			Description:   truncate(p.Description, 1000),
		})
	}
	return o.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "source_api"}, {Name: "external_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"name", "address", "lat", "lon", "updated_at"}),
	}).CreateInBatches(&rows, 50).Error
}

func (o *TripOrchestrator) loadHotels(dest *models.Destination, radiusM, minStars int, servedFrom string) []HotelView {
	var hotels []models.Hotel
	q := o.db.Where("destination_id = ?", dest.ID)
	if minStars > 0 {
		q = q.Where("stars >= ?", minStars)
	}
	if err := q.Find(&hotels).Error; err != nil {
		return []HotelView{}
	}
	hotels = uniqueHotels(hotels)

	views := make([]HotelView, 0, len(hotels))
	for _, h := range hotels {
		distance := distanceFrom(dest, h.Lat, h.Lon)
		// Hotels created by hand may have no coordinates: always list them.
		if distance != nil && *distance > float64(radiusM) {
			continue
		}
		views = append(views, HotelView{Hotel: h, DistanceM: distance, ServedFrom: servedFrom})
	}
	sort.SliceStable(views, func(i, j int) bool { return lessDistance(views[i].DistanceM, views[j].DistanceM) })
	if len(views) > maxHotelsReturned {
		views = views[:maxHotelsReturned]
	}
	return views
}

// =============================================================================
// Step 5: activities (cache-aside on `activities`)
// =============================================================================

func (o *TripOrchestrator) activitiesFor(ctx context.Context, dest *models.Destination, radiusM int, category string, force bool) ([]ActivityView, bool, []messages.Message) {
	cacheKey := fmt.Sprintf("activities|dest=%d|category=%s|radius=%d", dest.ID, category, radiusM)
	params := fmt.Sprintf("destination=%s category=%s radius=%dm", dest.Name, category, radiusM)

	if !force && o.isFresh(cacheKey) {
		o.log.RecordCacheHit(ctx, "Overpass API", "overpass_client.go", "activities", params)
		if o.geoapify.Configured() {
			o.log.RecordCacheHit(ctx, "Geoapify Places", "geoapify_client.go", "activities", params)
		}
		return o.loadActivities(dest, radiusM, category, ServedFromCache), true, nil
	}

	var (
		wg                      sync.WaitGroup
		fromOverpass, fromGeo   []clients.POI
		errOverpass, errGeoapfy error
	)
	wg.Add(1)
	go func() {
		defer wg.Done()
		overpassCtx, cancel := o.overpassContext(ctx)
		defer cancel()
		fromOverpass, errOverpass = o.overpass.FetchActivities(overpassCtx, dest.Lat, dest.Lon, radiusM, category)
	}()
	if o.geoapify.Configured() {
		wg.Add(1)
		go func() {
			defer wg.Done()
			fromGeo, errGeoapfy = o.geoapify.SearchActivities(ctx, dest.Lat, dest.Lon, radiusM, category)
		}()
	}
	wg.Wait()

	notices := providerNotices("activities", category, o.geoapify.Configured(), false, errOverpass, errGeoapfy)
	atLeastOneAnswered := errOverpass == nil || (o.geoapify.Configured() && errGeoapfy == nil)

	if atLeastOneAnswered {
		pois := mergePOIs(fromOverpass, fromGeo)
		if err := o.upsertActivities(dest.ID, pois); err != nil {
			notices = append(notices, messages.New("db.save_failed", "Activities could not be saved to SQLite: "+err.Error(), "kind", "activities", "error", err.Error()))
		} else {
			o.markSynced(cacheKey, dest, len(pois))
		}
		return o.loadActivities(dest, radiusM, category, ServedFromLive), false, notices
	}

	stale := o.loadActivities(dest, radiusM, category, ServedFromCache)
	if len(stale) > 0 {
		notices = append(notices, messages.New("places.stale", "Showing activities saved earlier in SQLite because no provider answered.", "kind", "activities"))
	}
	return stale, len(stale) > 0, notices
}

func (o *TripOrchestrator) upsertActivities(destinationID uint, pois []clients.POI) error {
	if len(pois) == 0 {
		return nil
	}
	rows := make([]models.Activity, 0, len(pois))
	for _, p := range pois {
		rows = append(rows, models.Activity{
			ExternalID:    p.ExternalID,
			SourceAPI:     p.SourceAPI,
			DestinationID: destinationID,
			Name:          truncate(p.Name, 300),
			Category:      p.Category,
			Address:       truncate(p.Address, 300),
			Lat:           p.Lat,
			Lon:           p.Lon,
			Website:       truncate(p.Website, 500),
			OpeningHours:  truncate(p.OpeningHours, 300),
			Description:   truncate(p.Description, 1000),
		})
	}
	return o.db.Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "source_api"}, {Name: "external_id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"name", "category", "address", "lat", "lon", "website", "opening_hours", "description", "updated_at",
		}),
	}).CreateInBatches(&rows, 50).Error
}

func (o *TripOrchestrator) loadActivities(dest *models.Destination, radiusM int, category, servedFrom string) []ActivityView {
	var activities []models.Activity
	if err := o.db.Where("destination_id = ? AND category = ?", dest.ID, category).Find(&activities).Error; err != nil {
		return []ActivityView{}
	}
	activities = uniqueActivities(activities)
	views := make([]ActivityView, 0, len(activities))
	for _, a := range activities {
		distance := distanceFrom(dest, a.Lat, a.Lon)
		if distance != nil && *distance > float64(radiusM) {
			continue
		}
		views = append(views, ActivityView{Activity: a, DistanceM: distance, ServedFrom: servedFrom})
	}
	sort.SliceStable(views, func(i, j int) bool { return lessDistance(views[i].DistanceM, views[j].DistanceM) })
	if len(views) > maxActivitiesReturned {
		views = views[:maxActivitiesReturned]
	}
	return views
}

// =============================================================================
// Step 6: events of the travel month (cache-aside on `activities`)
// =============================================================================

func (o *TripOrchestrator) eventsFor(ctx context.Context, dest *models.Destination, checkIn time.Time, force bool) ([]ActivityView, bool, []messages.Message) {
	month := checkIn.Format("2006-01")
	cacheKey := fmt.Sprintf("events|dest=%d|month=%s", dest.ID, month)
	params := fmt.Sprintf("destination=%s month=%s", dest.Name, month)

	if !force && o.isFresh(cacheKey) {
		o.log.RecordCacheHit(ctx, "Tavily Search", "tavily_client.go", "activities (events)", params)
		return o.loadEvents(dest, month, ServedFromCache), true, nil
	}

	if !o.tavily.Configured() {
		cached := o.loadEvents(dest, month, ServedFromCache)
		return cached, len(cached) > 0, []messages.Message{messages.New("events.no_tavily_key",
			"TAVILY_API_KEY is not set: local events for the travel month cannot be searched. Add the key to backend/.env to enable them.")}
	}

	results, err := o.tavily.SearchEvents(ctx, dest.Name, dest.Country, checkIn.Month(), checkIn.Year())
	if err != nil {
		cached := o.loadEvents(dest, month, ServedFromCache)
		return cached, len(cached) > 0, []messages.Message{messages.New("events.failed", "Tavily events search failed: "+err.Error(), "error", err.Error())}
	}

	rows := make([]models.Activity, 0, len(results))
	for _, r := range results {
		if strings.TrimSpace(r.Title) == "" || r.URL == "" {
			continue
		}
		// An event has no API identifier: its URL and month identify it.
		digest := sha1.Sum([]byte(r.URL))
		rows = append(rows, models.Activity{
			ExternalID:    hex.EncodeToString(digest[:8]) + "@" + month,
			SourceAPI:     models.SourceTavily,
			DestinationID: dest.ID,
			Name:          truncate(r.Title, 300),
			Category:      "event",
			Lat:           dest.Lat,
			Lon:           dest.Lon,
			Website:       truncate(r.URL, 500),
			Description:   truncate(r.Content, 600),
			EventDate:     month,
		})
	}
	if len(rows) > 0 {
		err := o.db.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "source_api"}, {Name: "external_id"}},
			DoUpdates: clause.AssignmentColumns([]string{"name", "website", "description", "updated_at"}),
		}).Create(&rows).Error
		if err != nil {
			return []ActivityView{}, false, []messages.Message{messages.New("db.save_failed", "Events could not be saved to SQLite: "+err.Error(), "kind", "events", "error", err.Error())}
		}
	}
	o.markSynced(cacheKey, dest, len(rows))
	return o.loadEvents(dest, month, ServedFromLive), false, nil
}

func (o *TripOrchestrator) loadEvents(dest *models.Destination, month, servedFrom string) []ActivityView {
	var events []models.Activity
	if err := o.db.Where("destination_id = ? AND category = ? AND event_date = ?", dest.ID, "event", month).
		Order("id").Find(&events).Error; err != nil {
		return []ActivityView{}
	}
	views := make([]ActivityView, 0, len(events))
	for _, e := range events {
		views = append(views, ActivityView{Activity: e, ServedFrom: servedFrom})
	}
	return views
}

// =============================================================================
// Flow B: on-demand hotel enrichment  (hotel row -> Tavily -> Scraper -> hotel row)
// =============================================================================

// EnrichResult is the answer to an enrichment request.
type EnrichResult struct {
	Hotel  *models.Hotel      `json:"hotel"`
	Cached bool               `json:"cached"`
	Steps  []messages.Message `json:"steps"`
	Notice *messages.Message  `json:"notice"`
}

// EnrichHotel completes a hotel row with data from its official website.
//
//  1. Input: the hotel name and its destination, both already in SQLite
//     (they came from Overpass, Geoapify, or a manual entry).
//  2. Tavily is called only when the row has no website: name + city ->
//     official website URL, saved to hotels.website.
//  3. The scraper reads that URL -> e-mail, phone, description, image,
//     saved to the same row together with enriched_at.
func (o *TripOrchestrator) EnrichHotel(ctx context.Context, hotelID uint, force bool) (*EnrichResult, error) {
	var hotel models.Hotel
	if err := o.db.Preload("Destination").First(&hotel, hotelID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	result := &EnrichResult{Hotel: &hotel, Steps: []messages.Message{}}
	step := func(code, text string, kv ...string) {
		result.Steps = append(result.Steps, messages.New(code, text, kv...))
	}
	notice := func(code, text string, kv ...string) { m := messages.New(code, text, kv...); result.Notice = &m }

	// CACHE HIT: enriched recently, nothing to call.
	if !force && hotel.EnrichedAt != nil && time.Since(*hotel.EnrichedAt) < enrichmentTTL {
		params := fmt.Sprintf("hotel_id=%d name=%q", hotel.ID, hotel.Name)
		o.log.RecordCacheHit(ctx, "Tavily Search", "tavily_client.go", "hotels", params)
		o.log.RecordCacheHit(ctx, "HTML Scraper (goquery)", "scraper_client.go", "hotels", params)
		result.Cached = true
		step("enrich.cached", "SQLite: already enriched on "+hotel.EnrichedAt.Format("2006-01-02 15:04")+", no API call", "date", hotel.EnrichedAt.Format("2006-01-02 15:04"))
		return result, nil
	}

	// Step 2: find the official website (Tavily), unless OSM already had it.
	website := hotel.Website
	if website != "" && websiteIsNonOfficial(website) {
		website = "" // a booking-platform link is not an official site: search again
	}
	if website == "" {
		city, country := "", ""
		if hotel.Destination != nil {
			city, country = hotel.Destination.Name, hotel.Destination.Country
		}
		found, err := o.tavily.FindHotelWebsite(ctx, hotel.Name, city, country)
		if err != nil {
			return nil, err
		}
		if found == "" {
			step("enrich.tavily_none", "Tavily: no official website found")
			notice("enrich.no_website", "Tavily found no official website for this hotel, so there was nothing to scrape. You can type a website in the Hotels Database Manager and enrich again.")
			return result, nil
		}
		website = found
		hotel.Website = found
		if err := o.db.Model(&models.Hotel{}).Where("id = ?", hotel.ID).Update("website", found).Error; err != nil {
			return nil, fmt.Errorf("save website: %w", err)
		}
		step("enrich.tavily_found", "Tavily: official website found, saved to hotels.website")
	} else {
		step("enrich.website_known", "SQLite: website already known, Tavily not called")
	}

	// Step 3: read the website (scraper).
	scraped, err := o.scraper.ScrapeHotelSite(ctx, website)
	if err != nil {
		step("enrich.scraper_failed", "Scraper: failed")
		notice("enrich.read_failed", "The website could not be read: "+err.Error(), "error", err.Error())
		return result, nil
	}

	updates := map[string]any{"enriched_at": time.Now()}
	// Contact details already present (from OpenStreetMap or typed by the
	// agency) are kept; scraped values only fill the gaps.
	if hotel.Email == "" && scraped.Email != "" {
		updates["email"] = truncate(scraped.Email, 160)
	}
	if hotel.Phone == "" && scraped.Phone != "" {
		updates["phone"] = truncate(scraped.Phone, 60)
	}
	if scraped.Description != "" {
		updates["description"] = truncate(scraped.Description, 1000)
	}
	if scraped.ImageURL != "" {
		updates["image_url"] = truncate(scraped.ImageURL, 500)
	}
	fields := make([]string, 0, len(updates))
	for field := range updates {
		if field != "enriched_at" {
			fields = append(fields, field)
		}
	}
	sort.Strings(fields)

	if err := o.db.Model(&models.Hotel{}).Where("id = ?", hotel.ID).Updates(updates).Error; err != nil {
		return nil, fmt.Errorf("save enrichment: %w", err)
	}
	if err := o.db.Preload("Destination").First(&hotel, hotelID).Error; err != nil {
		return nil, err
	}
	if len(fields) == 0 {
		step("enrich.scraper_nothing", "Scraper: page read, no new field found")
	} else {
		step("enrich.scraper_updated", "Scraper: page read, updated "+strings.Join(fields, ", "), "fields", strings.Join(fields, ", "))
	}
	return result, nil
}

func websiteIsNonOfficial(website string) bool {
	host := website
	if i := strings.Index(host, "://"); i >= 0 {
		host = host[i+3:]
	}
	if i := strings.IndexAny(host, "/?#"); i >= 0 {
		host = host[:i]
	}
	return clients.IsNonOfficialHost(host)
}

// =============================================================================
// Flow B: on-demand routing  (hotel row + activity rows -> Geoapify Routing)
// =============================================================================

// RouteLeg is the route from the hotel to one activity.
type RouteLeg struct {
	ActivityID   uint     `json:"activity_id"`
	ActivityName string   `json:"activity_name"`
	Mode         string   `json:"mode"`
	DistanceM    *float64 `json:"distance_m"`
	DurationS    *float64 `json:"duration_s"`
	// Source is "geoapify" for a real route, "straight_line" for the
	// great-circle distance computed when Geoapify is unavailable.
	Source       string            `json:"source"`
	Approximated bool              `json:"approximated"`
	Error        *messages.Message `json:"error"`
}

// RouteResult is the answer to a route calculation.
type RouteResult struct {
	Hotel  *models.Hotel     `json:"hotel"`
	Mode   string            `json:"mode"`
	Legs   []RouteLeg        `json:"legs"`
	Notice *messages.Message `json:"notice"`
}

// CalculateRoutes computes the route from a hotel to each selected activity.
// The coordinates come from SQLite rows that Overpass / Geoapify Places
// produced earlier; the travel mode comes from the user.
func (o *TripOrchestrator) CalculateRoutes(ctx context.Context, hotelID uint, activityIDs []uint, mode string) (*RouteResult, error) {
	var hotel models.Hotel
	if err := o.db.First(&hotel, hotelID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if hotel.Lat == 0 && hotel.Lon == 0 {
		return nil, conflict("hotel.no_coordinates", "this hotel has no coordinates: set its latitude and longitude in the Hotels Database Manager first")
	}

	var activities []models.Activity
	if err := o.db.Where("id IN ?", activityIDs).Find(&activities).Error; err != nil {
		return nil, err
	}
	if len(activities) == 0 {
		return nil, ErrNotFound
	}

	result := &RouteResult{Hotel: &hotel, Mode: mode, Legs: make([]RouteLeg, 0, len(activities))}
	if !o.geoapify.Configured() {
		m := messages.New("routes.no_geoapify_key", "GEOAPIFY_API_KEY is not set: road distances and travel times need Geoapify Routing. "+
			"The straight-line distance is shown instead; add the key to backend/.env for real routes.")
		result.Notice = &m
	}

	for _, a := range activities {
		leg := RouteLeg{ActivityID: a.ID, ActivityName: a.Name, Mode: mode}
		switch {
		case a.Category == "event":
			m := messages.New("routes.event_no_location", "events found on the web have no exact location")
			leg.Error = &m
		case !o.geoapify.Configured():
			leg.Source = "straight_line"
			d := clients.HaversineMeters(hotel.Lat, hotel.Lon, a.Lat, a.Lon)
			leg.DistanceM = &d
		default:
			route, err := o.geoapify.Route(ctx, hotel.Lat, hotel.Lon, a.Lat, a.Lon, mode)
			if err != nil {
				m := messages.From(err)
				leg.Error = &m
			} else {
				leg.Source = "geoapify"
				leg.DistanceM, leg.DurationS = &route.DistanceM, &route.DurationS
				leg.Approximated = route.Approximated
			}
		}
		result.Legs = append(result.Legs, leg)
	}
	return result, nil
}

// =============================================================================
// Cache bookkeeping and helpers
// =============================================================================

// isFresh reports whether the data set identified by cacheKey was written to
// SQLite less than cacheTTL ago.
func (o *TripOrchestrator) isFresh(cacheKey string) bool {
	var record models.SyncRecord
	if err := o.db.Where("cache_key = ?", cacheKey).First(&record).Error; err != nil {
		return false
	}
	return time.Since(record.SyncedAt) < o.cacheTTL
}

// markSynced records that the data set identified by cacheKey is now fresh.
func (o *TripOrchestrator) markSynced(cacheKey string, dest *models.Destination, itemCount int) {
	now := time.Now()
	record := models.SyncRecord{CacheKey: cacheKey, DestinationID: dest.ID, ItemCount: itemCount, SyncedAt: now}
	o.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "cache_key"}},
		DoUpdates: clause.AssignmentColumns([]string{"item_count", "synced_at"}),
	}).Create(&record)
	o.db.Model(&models.Destination{}).Where("id = ?", dest.ID).Update("last_synced_at", now)
}

// mergePOIs joins the Overpass and Geoapify lists without duplicates.
// Geoapify Places is itself built on OpenStreetMap, so the same object often
// comes back from both: it is recognised by its OSM reference, or by an
// identical name at almost the same position. Overpass wins.
func mergePOIs(fromOverpass, fromGeoapify []clients.POI) []clients.POI {
	merged := make([]clients.POI, 0, len(fromOverpass)+len(fromGeoapify))
	seenRefs := make(map[string]bool, len(fromOverpass))
	for _, p := range fromOverpass {
		merged = append(merged, p)
		seenRefs[p.OSMRef] = true
	}
	for _, g := range fromGeoapify {
		if g.OSMRef != "" && seenRefs[g.OSMRef] {
			continue
		}
		duplicate := false
		for _, p := range fromOverpass {
			if normalizeKey(p.Name) == normalizeKey(g.Name) &&
				clients.HaversineMeters(p.Lat, p.Lon, g.Lat, g.Lon) < duplicateDistanceM {
				duplicate = true
				break
			}
		}
		if !duplicate {
			merged = append(merged, g)
		}
	}
	return merged
}

// samePlace reports whether two stored rows describe one real place: the
// same name, at almost the same position. Rows without coordinates (some
// hotels typed by the agency) are never merged.
func samePlace(nameA string, latA, lonA float64, nameB string, latB, lonB float64) bool {
	if (latA == 0 && lonA == 0) || (latB == 0 && lonB == 0) {
		return false
	}
	return normalizeKey(nameA) == normalizeKey(nameB) &&
		clients.HaversineMeters(latA, lonA, latB, lonB) < duplicateDistanceM
}

// uniqueHotels keeps one row per hotel. mergePOIs removes duplicates inside
// one search, but a hotel can still be stored twice when Overpass answered in
// one search and Geoapify in another: each row has its own
// (source_api, external_id). Of two rows for the same place, the more
// complete one is shown.
func uniqueHotels(rows []models.Hotel) []models.Hotel {
	completeness := func(h models.Hotel) int {
		score := 0
		if h.EnrichedAt != nil {
			score += 4
		}
		if h.Address != "" {
			score += 2
		}
		if h.Stars > 0 {
			score++
		}
		if h.Website != "" || h.Phone != "" {
			score++
		}
		return score
	}
	sort.SliceStable(rows, func(i, j int) bool { return completeness(rows[i]) > completeness(rows[j]) })

	kept := make([]models.Hotel, 0, len(rows))
	for _, row := range rows {
		duplicate := false
		for _, k := range kept {
			if samePlace(row.Name, row.Lat, row.Lon, k.Name, k.Lat, k.Lon) {
				duplicate = true
				break
			}
		}
		if !duplicate {
			kept = append(kept, row)
		}
	}
	return kept
}

// uniqueActivities does for activities what uniqueHotels does for hotels.
func uniqueActivities(rows []models.Activity) []models.Activity {
	completeness := func(a models.Activity) int {
		score := 0
		if a.OpeningHours != "" {
			score += 2
		}
		if a.Address != "" {
			score++
		}
		if a.Website != "" {
			score++
		}
		return score
	}
	sort.SliceStable(rows, func(i, j int) bool { return completeness(rows[i]) > completeness(rows[j]) })

	kept := make([]models.Activity, 0, len(rows))
	for _, row := range rows {
		duplicate := false
		for _, k := range kept {
			if samePlace(row.Name, row.Lat, row.Lon, k.Name, k.Lat, k.Lon) {
				duplicate = true
				break
			}
		}
		if !duplicate {
			kept = append(kept, row)
		}
	}
	return kept
}

// overpassContext returns the context of one Overpass lookup. Its deadline
// covers every mirror the client may try; cancelling it also stops the HTTP
// request in flight, so the goroutine that made the call always returns.
func (o *TripOrchestrator) overpassContext(ctx context.Context) (context.Context, context.CancelFunc) {
	budget := overpassBudgetAlone
	if o.geoapify.Configured() {
		budget = overpassBudgetWithBackup
	}
	return context.WithTimeout(ctx, budget)
}

// providerNotices explains, in the search answer, which place provider
// failed or was skipped. A failure is mentioned only when it cost the user
// something: if the other provider answered, the results are there and the
// search says nothing (the failed call is still recorded in api_call_logs).
// explainMissingKey is set by one caller only, so a search mentions the
// missing Geoapify key once.
//
// kind is "hotels" or "activities"; category is the activity category, if any.
func providerNotices(kind, category string, geoapifyConfigured, explainMissingKey bool, errOverpass, errGeoapify error) []messages.Message {
	what := kind
	if category != "" {
		what = category + " " + kind
	}
	overpassAnswered := errOverpass == nil
	geoapifyAnswered := geoapifyConfigured && errGeoapify == nil

	var notices []messages.Message
	if !overpassAnswered && !geoapifyAnswered {
		notices = append(notices, messages.New("places.overpass_failed",
			fmt.Sprintf("Overpass could not return %s (%v).", what, errOverpass),
			"kind", kind, "category", category, "error", errOverpass.Error()))
	}
	switch {
	case !geoapifyConfigured && explainMissingKey:
		notices = append(notices, messages.New("places.no_geoapify_key",
			"GEOAPIFY_API_KEY is not set: hotels and activities come from Overpass only. Add the key to backend/.env to also query Geoapify Places."))
	case !geoapifyConfigured:
		// explained once by the hotels step
	case errGeoapify != nil && !overpassAnswered:
		notices = append(notices, messages.New("places.geoapify_failed",
			fmt.Sprintf("Geoapify Places could not return %s (%v).", what, errGeoapify),
			"kind", kind, "category", category, "error", errGeoapify.Error()))
	}
	return notices
}

func normalizeKey(s string) string {
	return strings.Join(strings.Fields(strings.ToLower(s)), " ")
}

// distanceFrom returns the distance between the city centre and a point, or
// nil when the point has no coordinates.
func distanceFrom(dest *models.Destination, lat, lon float64) *float64 {
	if lat == 0 && lon == 0 {
		return nil
	}
	d := clients.HaversineMeters(dest.Lat, dest.Lon, lat, lon)
	return &d
}

// lessDistance sorts by distance, unknown distances last.
func lessDistance(a, b *float64) bool {
	switch {
	case a == nil:
		return false
	case b == nil:
		return true
	default:
		return *a < *b
	}
}
