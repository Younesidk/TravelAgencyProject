package clients

// Geoapify client: three services behind one API key (GEOAPIFY_API_KEY).
//
//	Geocode        GET /v1/geocode/search   city name            -> lat/lon, country, timezone
//	SearchHotels   GET /v2/places           lat/lon + radius     -> hotels
//	SearchActivities GET /v2/places         lat/lon + category   -> points of interest
//	Route          GET /v1/routing          two lat/lon + mode   -> distance and duration
//
// Coordinate order is the classic trap of this API:
//   - Places filters and bias use "lon,lat"  (circle:LON,LAT,radius);
//   - Routing waypoints use "lat,lon"        (LAT,LON|LAT,LON).

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	geoapifyAPIName = "Geoapify"
	geoapifyFile    = "geoapify_client.go"
	geoapifyBaseURL = "https://api.geoapify.com"
)

// RouteModes lists the travel modes the UI offers.
var RouteModes = []string{"drive", "transit", "walk", "bicycle"}

// geoapifyCategories maps our activity categories to Geoapify Places categories.
var geoapifyCategories = map[string]string{
	"attraction": "tourism.attraction,tourism.sights",
	"museum":     "entertainment.museum",
	"restaurant": "catering.restaurant",
	"park":       "leisure.park",
}

// GeoapifyClient talks to api.geoapify.com.
type GeoapifyClient struct {
	apiKey string
	http   *http.Client
	rec    Recorder
}

// NewGeoapifyClient builds the client. An empty key is allowed: every method
// then returns a MissingKeyError and the orchestrator uses its fallbacks.
func NewGeoapifyClient(apiKey string, rec Recorder) *GeoapifyClient {
	return &GeoapifyClient{
		apiKey: apiKey,
		http:   &http.Client{Timeout: 15 * time.Second},
		rec:    rec,
	}
}

// Configured reports whether an API key is set.
func (c *GeoapifyClient) Configured() bool { return c.apiKey != "" }

func (c *GeoapifyClient) missingKey() error {
	return &MissingKeyError{API: geoapifyAPIName, EnvVar: "GEOAPIFY_API_KEY"}
}

// ---------------------------------------------------------------------------
// Geocoding
// ---------------------------------------------------------------------------

type geoapifyGeocodeResponse struct {
	Results []struct {
		Name      string  `json:"name"`
		City      string  `json:"city"`
		Country   string  `json:"country"`
		Formatted string  `json:"formatted"`
		Lat       float64 `json:"lat"`
		Lon       float64 `json:"lon"`
		Timezone  struct {
			Name string `json:"name"`
		} `json:"timezone"`
	} `json:"results"`
}

// Geocode resolves a city name to coordinates.
// Input: free-text city. Output: the best match (limit=1).
func (c *GeoapifyClient) Geocode(ctx context.Context, city string) (*GeocodeResult, error) {
	if !c.Configured() {
		return nil, c.missingKey()
	}

	q := url.Values{}
	q.Set("text", city)
	q.Set("type", "city")
	q.Set("limit", "1")
	q.Set("lang", "en")
	q.Set("format", "json")
	q.Set("apiKey", c.apiKey)

	endpoint := geoapifyBaseURL + "/v1/geocode/search"
	var payload geoapifyGeocodeResponse
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      "Geoapify Geocoding",
		file:     geoapifyFile,
		endpoint: endpoint,
		params:   fmt.Sprintf("text=%q type=city limit=1", city),
	}, endpoint+"?"+q.Encode(), &payload)
	if err != nil {
		return nil, err
	}
	if len(payload.Results) == 0 {
		return nil, fmt.Errorf("Geoapify Geocoding found no city matching %q: %w", city, ErrNoMatch)
	}

	r := payload.Results[0]
	name := firstNonEmpty(r.City, r.Name, strings.Split(r.Formatted, ",")[0])
	return &GeocodeResult{
		Name:     strings.TrimSpace(name),
		Country:  r.Country,
		Lat:      r.Lat,
		Lon:      r.Lon,
		Timezone: r.Timezone.Name,
		Source:   "geoapify",
	}, nil
}

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

type geoapifyPlacesResponse struct {
	Features []struct {
		Properties struct {
			PlaceID      string  `json:"place_id"`
			Name         string  `json:"name"`
			Formatted    string  `json:"formatted"`
			AddressLine2 string  `json:"address_line2"`
			Lat          float64 `json:"lat"`
			Lon          float64 `json:"lon"`
			Website      string  `json:"website"`
			OpeningHours string  `json:"opening_hours"`
			Contact      struct {
				Phone string `json:"phone"`
				Email string `json:"email"`
			} `json:"contact"`
			Datasource struct {
				// Raw holds the original OpenStreetMap tags (osm_id, osm_type, stars...).
				Raw map[string]any `json:"raw"`
			} `json:"datasource"`
		} `json:"properties"`
	} `json:"features"`
}

// SearchHotels returns hotels within radiusM metres of a point.
// minStars > 0 keeps only hotels whose star rating is known and high enough.
func (c *GeoapifyClient) SearchHotels(ctx context.Context, lat, lon float64, radiusM, minStars int) ([]POI, error) {
	pois, err := c.searchPlaces(ctx, "accommodation.hotel", "hotel", lat, lon, radiusM, 40)
	if err != nil {
		return nil, err
	}
	if minStars <= 0 {
		return pois, nil
	}
	filtered := pois[:0]
	for _, p := range pois {
		if p.Stars >= minStars {
			filtered = append(filtered, p)
		}
	}
	return filtered, nil
}

// SearchActivities returns points of interest of one category
// (attraction, museum, restaurant, park) within radiusM metres of a point.
func (c *GeoapifyClient) SearchActivities(ctx context.Context, lat, lon float64, radiusM int, category string) ([]POI, error) {
	geoCategory, ok := geoapifyCategories[category]
	if !ok {
		return nil, fmt.Errorf("Geoapify Places: unsupported category %q", category)
	}
	return c.searchPlaces(ctx, geoCategory, category, lat, lon, radiusM, 40)
}

func (c *GeoapifyClient) searchPlaces(ctx context.Context, geoCategories, category string, lat, lon float64, radiusM, limit int) ([]POI, error) {
	if !c.Configured() {
		return nil, c.missingKey()
	}

	// Places uses LON,LAT order for both the circle filter and the bias point.
	lonLat := formatCoord(lon) + "," + formatCoord(lat)

	q := url.Values{}
	q.Set("categories", geoCategories)
	q.Set("filter", fmt.Sprintf("circle:%s,%d", lonLat, radiusM))
	q.Set("bias", "proximity:"+lonLat)
	q.Set("limit", strconv.Itoa(limit))
	q.Set("lang", "en")
	q.Set("apiKey", c.apiKey)

	endpoint := geoapifyBaseURL + "/v2/places"
	var payload geoapifyPlacesResponse
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      "Geoapify Places",
		file:     geoapifyFile,
		endpoint: endpoint,
		params:   fmt.Sprintf("categories=%s filter=circle:%s,%d (lon,lat,radius_m) limit=%d", geoCategories, lonLat, radiusM, limit),
	}, endpoint+"?"+q.Encode(), &payload)
	if err != nil {
		return nil, err
	}

	pois := make([]POI, 0, len(payload.Features))
	for _, f := range payload.Features {
		p := f.Properties
		if strings.TrimSpace(p.Name) == "" || p.PlaceID == "" {
			continue // unnamed places are useless in a hotel or activity list
		}
		raw := p.Datasource.Raw
		pois = append(pois, POI{
			SourceAPI:    "geoapify",
			ExternalID:   p.PlaceID,
			OSMRef:       osmRefFromRaw(raw),
			Name:         p.Name,
			Category:     category,
			Address:      firstNonEmpty(p.AddressLine2, p.Formatted),
			Lat:          p.Lat,
			Lon:          p.Lon,
			Stars:        parseStars(rawString(raw, "stars")),
			Website:      firstNonEmpty(p.Website, rawString(raw, "website")),
			Phone:        firstNonEmpty(p.Contact.Phone, rawString(raw, "phone")),
			Email:        firstNonEmpty(p.Contact.Email, rawString(raw, "email")),
			OpeningHours: firstNonEmpty(p.OpeningHours, rawString(raw, "opening_hours")),
			Description:  rawString(raw, "description"),
		})
	}
	return pois, nil
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

// RouteResult is the distance and travel time between two points.
type RouteResult struct {
	Mode      string  `json:"mode"`
	DistanceM float64 `json:"distance_m"`
	DurationS float64 `json:"duration_s"`
	// Approximated is true when transit was computed with Geoapify's
	// "approximated_transit" mode because exact timetables were unavailable.
	Approximated bool `json:"approximated"`
}

type geoapifyRoutingResponse struct {
	Features []struct {
		Properties struct {
			Distance float64 `json:"distance"` // metres
			Time     float64 `json:"time"`     // seconds
		} `json:"properties"`
	} `json:"features"`
}

// Route computes the route between two points for one travel mode
// (drive, transit, walk, bicycle).
func (c *GeoapifyClient) Route(ctx context.Context, fromLat, fromLon, toLat, toLon float64, mode string) (*RouteResult, error) {
	if !c.Configured() {
		return nil, c.missingKey()
	}
	if !isRouteMode(mode) {
		return nil, fmt.Errorf("Geoapify Routing: unsupported mode %q (use drive, transit, walk or bicycle)", mode)
	}

	result, err := c.route(ctx, fromLat, fromLon, toLat, toLon, mode)
	if err != nil && mode == "transit" {
		// Timetable-based transit only exists for some regions. Geoapify's
		// approximated mode estimates public transport anywhere.
		if approx, errApprox := c.route(ctx, fromLat, fromLon, toLat, toLon, "approximated_transit"); errApprox == nil {
			approx.Mode = "transit"
			approx.Approximated = true
			return approx, nil
		}
	}
	return result, err
}

func (c *GeoapifyClient) route(ctx context.Context, fromLat, fromLon, toLat, toLon float64, mode string) (*RouteResult, error) {
	// Routing uses LAT,LON order, the opposite of Places.
	waypoints := fmt.Sprintf("%s,%s|%s,%s",
		formatCoord(fromLat), formatCoord(fromLon), formatCoord(toLat), formatCoord(toLon))

	q := url.Values{}
	q.Set("waypoints", waypoints)
	q.Set("mode", mode)
	q.Set("apiKey", c.apiKey)

	endpoint := geoapifyBaseURL + "/v1/routing"
	var payload geoapifyRoutingResponse
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      "Geoapify Routing",
		file:     geoapifyFile,
		endpoint: endpoint,
		params:   fmt.Sprintf("waypoints=%s (lat,lon|lat,lon) mode=%s", waypoints, mode),
	}, endpoint+"?"+q.Encode(), &payload)
	if err != nil {
		return nil, err
	}
	if len(payload.Features) == 0 {
		return nil, fmt.Errorf("Geoapify Routing found no %s route between these points", mode)
	}
	props := payload.Features[0].Properties
	return &RouteResult{Mode: mode, DistanceM: props.Distance, DurationS: props.Time}, nil
}

func isRouteMode(mode string) bool {
	for _, m := range RouteModes {
		if m == mode {
			return true
		}
	}
	return false
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

func formatCoord(v float64) string { return strconv.FormatFloat(v, 'f', 6, 64) }

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

// rawString reads one OSM tag from Geoapify's datasource.raw object, whose
// values can be strings or numbers.
func rawString(raw map[string]any, key string) string {
	switch v := raw[key].(type) {
	case string:
		return v
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	default:
		return ""
	}
}

// osmRefFromRaw rebuilds the OpenStreetMap reference ("node/123") of a place
// so the orchestrator can tell that Overpass already returned the same object.
func osmRefFromRaw(raw map[string]any) string {
	id := rawString(raw, "osm_id")
	if id == "" {
		return ""
	}
	switch rawString(raw, "osm_type") {
	case "n":
		return "node/" + id
	case "w":
		return "way/" + id
	case "r":
		return "relation/" + id
	default:
		return ""
	}
}
