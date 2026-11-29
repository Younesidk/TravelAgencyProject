package handlers

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"travelagency/internal/config"
	"travelagency/internal/models"
)

// LogHandler serves the API Inspector: the call timeline and the map of
// "which API lives in which file".
type LogHandler struct {
	db  *gorm.DB
	cfg config.Config
}

// List handles GET /api/logs?limit=&api_name=&trigger=: newest calls first.
func (h *LogHandler) List(c *gin.Context) {
	limit, err := strconv.Atoi(c.DefaultQuery("limit", "150"))
	if err != nil || limit < 1 || limit > 1000 {
		limit = 150
	}
	q := h.db.Order("id DESC").Limit(limit)
	if api := c.Query("api_name"); api != "" {
		q = q.Where("api_name = ?", api)
	}
	if trigger := c.Query("trigger"); trigger != "" {
		q = q.Where("trigger_action = ?", trigger)
	}

	var logs []models.ApiCallLog
	if err := q.Find(&logs).Error; err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, logs)
}

// Clear handles DELETE /api/logs: empties the timeline before a demo.
func (h *LogHandler) Clear(c *gin.Context) {
	if err := h.db.Where("1 = 1").Delete(&models.ApiCallLog{}).Error; err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.Status(http.StatusNoContent)
}

// apiCatalogEntry describes one external API for the inspector.
type apiCatalogEntry struct {
	Name        string   `json:"name"`
	LogNames    []string `json:"log_names"` // api_name values this API writes in api_call_logs
	File        string   `json:"file"`
	Functions   []string `json:"functions"`
	Inputs      string   `json:"inputs"`
	TriggeredBy string   `json:"triggered_by"`
	FeedsInto   string   `json:"feeds_into"`
	NeedsKey    bool     `json:"needs_key"`
	EnvVar      string   `json:"env_var"`
	Configured  bool     `json:"configured"`
}

// Catalog handles GET /api/meta/apis: one entry per external API with the
// Go file that implements it. None of them needs a key.
func (h *LogHandler) Catalog(c *gin.Context) {
	const dir = "backend/internal/clients/"
	c.JSON(http.StatusOK, []apiCatalogEntry{
		{
			Name:        "Nominatim (OpenStreetMap search)",
			LogNames:    []string{"Nominatim (OpenStreetMap)"},
			File:        dir + "nominatim_client.go",
			Functions:   []string{"SearchHotels", "SearchActivities"},
			Inputs:      "lat/lon + radius + category (hotel, attraction, museum, restaurant, park)",
			TriggeredBy: "Search (cache miss), next to Overpass",
			FeedsInto:   "hotels, activities (with website, phone, opening hours when OpenStreetMap has them)",
			Configured:  true,
		},
		{
			Name:        "Overpass API (OpenStreetMap)",
			LogNames:    []string{"Overpass API"},
			File:        dir + "overpass_client.go",
			Functions:   []string{"FetchHotels", "FetchActivities"},
			Inputs:      "lat/lon + radius + min stars; lat/lon + radius + category",
			TriggeredBy: "Search (cache miss)",
			FeedsInto:   "hotels, activities (incl. opening_hours and websites)",
			Configured:  true,
		},
		{
			Name:        "HTML Scraper (goquery)",
			LogNames:    []string{"HTML Scraper (goquery)"},
			File:        dir + "scraper_client.go",
			Functions:   []string{"ScrapeHotelSite"},
			Inputs:      "hotel website URL (from OpenStreetMap or the agency)",
			TriggeredBy: "\"Enrich info\" button",
			FeedsInto:   "hotels.email, phone, description, image_url, enriched_at",
			Configured:  true,
		},
		{
			Name:        "Open-Meteo (Forecast, Archive, Geocoding)",
			LogNames:    []string{"Open-Meteo Forecast", "Open-Meteo Archive", "Open-Meteo Geocoding"},
			File:        dir + "weather_client.go",
			Functions:   []string{"TripWeather", "GeocodeCity"},
			Inputs:      "lat/lon + check-in + check-out; city name (geocoding)",
			TriggeredBy: "Every search",
			FeedsInto:   "Weather panel (daily + hourly, or historical average); destinations (lat/lon, country, time zone)",
			Configured:  true,
		},
		{
			Name:        "TimeAPI.io",
			LogNames:    []string{"TimeAPI.io", "Open-Meteo Timezone"},
			File:        dir + "time_client.go",
			Functions:   []string{"LocalTime"},
			Inputs:      "lat/lon",
			TriggeredBy: "Every search",
			FeedsInto:   "Local time card; destinations.timezone",
			Configured:  true,
		},
		{
			Name:        "OpenSky Network",
			LogNames:    []string{"OpenSky Network"},
			File:        dir + "flight_client.go",
			Functions:   []string{"StatusByFlightNumber"},
			Inputs:      "flight number, converted to an ICAO callsign",
			TriggeredBy: "Flights tab",
			FeedsInto:   "live position shown; bookings.flight_* when a flight is attached to a booking",
			Configured:  true,
		},
		{
			Name:        "Google News RSS",
			LogNames:    []string{"Google News RSS"},
			File:        dir + "news_client.go",
			Functions:   []string{"Search"},
			Inputs:      "search text (tourism in Algeria, one query per watch topic; city + month for events)",
			TriggeredBy: "Strategic watch (every hour and the Refresh button); Search (events of the travel month)",
			FeedsInto:   "feed_items (media, technologie, commerciale, societale); activities of category event",
			Configured:  true,
		},
		{
			Name:        "Mastodon",
			LogNames:    []string{"Mastodon"},
			File:        dir + "mastodon_client.go",
			Functions:   []string{"TagTimeline"},
			Inputs:      "hashtag (Algerie, Algeria, Djanet, Sahara, Timimoun)",
			TriggeredBy: "Strategic watch (every hour and the Refresh button)",
			FeedsInto:   "feed_items (social)",
			Configured:  true,
		},
		{
			Name:        "Bank of Algeria",
			LogNames:    []string{"Bank of Algeria"},
			File:        dir + "exchange_client.go",
			Functions:   []string{"EURRate", "ParseEURRate"},
			Inputs:      "none (official daily rate table)",
			TriggeredBy: "Strategic watch (every hour and the Refresh button)",
			FeedsInto:   "exchange_rates; prices also shown in DZD",
			Configured:  true,
		},
		{
			Name:        "Page watcher",
			LogNames:    []string{"Page watcher"},
			File:        dir + "pagewatch_client.go",
			Functions:   []string{"Fingerprint", "VisibleText"},
			Inputs:      "page URL (agencies, competitors, APS, French travel advice)",
			TriggeredBy: "Strategic watch (every hour and the Refresh button)",
			FeedsInto:   "watched_pages (SHA-256, status), page_changes",
			Configured:  true,
		},
	})
}
