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
// Go file that implements it and whether its key is configured.
func (h *LogHandler) Catalog(c *gin.Context) {
	const dir = "backend/internal/clients/"
	c.JSON(http.StatusOK, []apiCatalogEntry{
		{
			Name:        "Geoapify (Geocoding, Places, Routing)",
			LogNames:    []string{"Geoapify Geocoding", "Geoapify Places", "Geoapify Routing"},
			File:        dir + "geoapify_client.go",
			Functions:   []string{"Geocode", "SearchHotels", "SearchActivities", "Route"},
			Inputs:      "city name; lat/lon + radius + category + min stars; two lat/lon + travel mode",
			TriggeredBy: "Search (cache miss) and the route calculator",
			FeedsInto:   "destinations, hotels, activities; its lat/lon feed Overpass, Open-Meteo, TimeAPI and Routing",
			NeedsKey:    true, EnvVar: "GEOAPIFY_API_KEY", Configured: h.cfg.GeoapifyKey != "",
		},
		{
			Name:        "Overpass API (OpenStreetMap)",
			LogNames:    []string{"Overpass API"},
			File:        dir + "overpass_client.go",
			Functions:   []string{"FetchHotels", "FetchActivities"},
			Inputs:      "lat/lon + radius + min stars; lat/lon + radius + category",
			TriggeredBy: "Search (cache miss)",
			FeedsInto:   "hotels, activities (incl. opening_hours); hotel names feed Tavily",
			Configured:  true,
		},
		{
			Name:        "Tavily Search",
			LogNames:    []string{"Tavily Search"},
			File:        dir + "tavily_client.go",
			Functions:   []string{"Search", "FindHotelWebsite", "SearchEvents"},
			Inputs:      "hotel name + city + country; city + country + month + year",
			TriggeredBy: "\"Enrich info\" button; Search (events, cache miss)",
			FeedsInto:   "hotels.website (then read by the scraper); activities of category event",
			NeedsKey:    true, EnvVar: "TAVILY_API_KEY", Configured: h.cfg.TavilyKey != "",
		},
		{
			Name:        "HTML Scraper (goquery)",
			LogNames:    []string{"HTML Scraper (goquery)"},
			File:        dir + "scraper_client.go",
			Functions:   []string{"ScrapeHotelSite"},
			Inputs:      "hotel website URL (from OpenStreetMap, Tavily or the agency)",
			TriggeredBy: "\"Enrich info\" button",
			FeedsInto:   "hotels.email, phone, description, image_url, enriched_at",
			Configured:  true,
		},
		{
			Name:        "Open-Meteo (Forecast, Archive, Geocoding)",
			LogNames:    []string{"Open-Meteo Forecast", "Open-Meteo Archive", "Open-Meteo Geocoding"},
			File:        dir + "weather_client.go",
			Functions:   []string{"TripWeather", "GeocodeCity"},
			Inputs:      "lat/lon + check-in + check-out; city name (geocoding fallback)",
			TriggeredBy: "Every search",
			FeedsInto:   "Weather panel (daily + hourly, or historical average); destinations when Geoapify has no key",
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
			Name:        "AviationStack + OpenSky Network",
			LogNames:    []string{"AviationStack", "OpenSky Network"},
			File:        dir + "flight_client.go",
			Functions:   []string{"StatusByFlightNumber", "StatusByAirport", "SearchFlights"},
			Inputs:      "flight number; airport + direction; origin + destination + departure date + return date",
			TriggeredBy: "Flights tab",
			FeedsInto:   "bookings.flight_* when a flight is attached to a booking",
			NeedsKey:    true, EnvVar: "AVIATIONSTACK_API_KEY", Configured: h.cfg.AviationStackKey != "",
		},
	})
}
