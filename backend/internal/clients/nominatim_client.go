package clients

// Nominatim client: the public search engine of OpenStreetMap. No key, no
// account.
//
//	SearchHotels      lat/lon + radius            -> hotels (and hostels)
//	SearchActivities  lat/lon + radius + category -> attractions, museums, restaurants, parks
//
// Nominatim answers in one or two seconds where Overpass (same OpenStreetMap
// data, other server) is often overloaded, so a search still finds places
// when Overpass times out. The usage policy asks for at most one request per
// second and an identifying User-Agent: both are respected here.

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	nominatimAPIName  = "Nominatim (OpenStreetMap)"
	nominatimFile     = "nominatim_client.go"
	nominatimEndpoint = "https://nominatim.openstreetmap.org/search"
	nominatimLimit    = 40
)

// nominatimPhrases are the search words of each category; Nominatim reads
// them as OpenStreetMap "special phrases" (hotel -> tourism=hotel...).
var nominatimPhrases = map[string]string{
	"hotel":      "hotel",
	"attraction": "attraction",
	"museum":     "museum",
	"restaurant": "restaurant",
	"park":       "park",
}

// NominatimClient talks to nominatim.openstreetmap.org.
type NominatimClient struct {
	http *http.Client
	rec  Recorder

	mu   sync.Mutex
	last time.Time
}

// NewNominatimClient builds the client.
func NewNominatimClient(rec Recorder) *NominatimClient {
	return &NominatimClient{http: &http.Client{Timeout: 12 * time.Second}, rec: rec}
}

type nominatimPlace struct {
	OSMType     string            `json:"osm_type"`
	OSMID       int64             `json:"osm_id"`
	Lat         string            `json:"lat"`
	Lon         string            `json:"lon"`
	Category    string            `json:"category"`
	Type        string            `json:"type"`
	Name        string            `json:"name"`
	DisplayName string            `json:"display_name"`
	Address     map[string]string `json:"address"`
	ExtraTags   map[string]string `json:"extratags"`
}

// SearchHotels returns the named hotels within radiusM metres of a point.
func (c *NominatimClient) SearchHotels(ctx context.Context, lat, lon float64, radiusM, minStars int) ([]POI, error) {
	pois, err := c.search(ctx, "hotel", lat, lon, radiusM)
	if err != nil {
		return nil, err
	}
	kept := pois[:0]
	for _, p := range pois {
		if p.Stars >= minStars {
			kept = append(kept, p)
		}
	}
	return kept, nil
}

// SearchActivities returns the named places of one category within radiusM.
func (c *NominatimClient) SearchActivities(ctx context.Context, lat, lon float64, radiusM int, category string) ([]POI, error) {
	if _, ok := nominatimPhrases[category]; !ok {
		return nil, fmt.Errorf("Nominatim: unsupported category %q", category)
	}
	return c.search(ctx, category, lat, lon, radiusM)
}

func (c *NominatimClient) search(ctx context.Context, category string, lat, lon float64, radiusM int) ([]POI, error) {
	// A bounding box around the point; places outside the circle are dropped
	// later, when the results are read from SQLite.
	dLat := float64(radiusM) / 111320
	dLon := float64(radiusM) / (111320 * math.Max(math.Cos(lat*math.Pi/180), 0.01))
	q := url.Values{
		"q":              {nominatimPhrases[category]},
		"format":         {"jsonv2"},
		"limit":          {strconv.Itoa(nominatimLimit)},
		"bounded":        {"1"},
		"viewbox":        {fmt.Sprintf("%s,%s,%s,%s", formatCoord(lon-dLon), formatCoord(lat+dLat), formatCoord(lon+dLon), formatCoord(lat-dLat))},
		"extratags":      {"1"},
		"addressdetails": {"1"},
	}

	c.waitTurn(ctx)
	var places []nominatimPlace
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      nominatimAPIName,
		file:     nominatimFile,
		endpoint: nominatimEndpoint,
		params:   fmt.Sprintf("q=%s around %s,%s radius=%dm", nominatimPhrases[category], formatCoord(lat), formatCoord(lon), radiusM),
	}, nominatimEndpoint+"?"+q.Encode(), &places)
	if err != nil {
		return nil, err
	}

	pois := make([]POI, 0, len(places))
	for _, p := range places {
		name := strings.TrimSpace(p.Name)
		pLat, errLat := strconv.ParseFloat(p.Lat, 64)
		pLon, errLon := strconv.ParseFloat(p.Lon, 64)
		if name == "" || errLat != nil || errLon != nil || !matchesCategory(category, p) {
			continue
		}
		ref := p.OSMType + "/" + strconv.FormatInt(p.OSMID, 10)
		tags := p.ExtraTags
		poi := POI{
			SourceAPI:    "nominatim",
			ExternalID:   ref,
			OSMRef:       ref,
			Name:         name,
			Category:     category,
			Address:      nominatimAddress(p.Address),
			Lat:          pLat,
			Lon:          pLon,
			Stars:        parseStars(tags["stars"]),
			Website:      firstNonEmpty(tags["website"], tags["contact:website"], tags["url"]),
			Phone:        firstNonEmpty(tags["phone"], tags["contact:phone"]),
			Email:        firstNonEmpty(tags["email"], tags["contact:email"]),
			OpeningHours: tags["opening_hours"],
		}
		if category == "hotel" {
			poi.Category = ""
		}
		pois = append(pois, poi)
	}
	return pois, nil
}

// matchesCategory keeps only the OpenStreetMap kinds a category stands for
// (a search for "park" can also return a car park or a road named "Park").
func matchesCategory(category string, p nominatimPlace) bool {
	switch category {
	case "hotel":
		return p.Category == "tourism" && (p.Type == "hotel" || p.Type == "hostel" || p.Type == "guest_house" || p.Type == "motel")
	case "attraction":
		return p.Category == "tourism" && (p.Type == "attraction" || p.Type == "viewpoint" || p.Type == "theme_park")
	case "museum":
		return p.Category == "tourism" && (p.Type == "museum" || p.Type == "gallery")
	case "restaurant":
		return p.Category == "amenity" && p.Type == "restaurant"
	case "park":
		return p.Category == "leisure" && (p.Type == "park" || p.Type == "garden")
	}
	return false
}

// waitTurn keeps at least one second between two requests (usage policy).
func (c *NominatimClient) waitTurn(ctx context.Context) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if wait := time.Second - time.Since(c.last); wait > 0 {
		select {
		case <-time.After(wait):
		case <-ctx.Done():
		}
	}
	c.last = time.Now()
}

func nominatimAddress(a map[string]string) string {
	street := strings.TrimSpace(strings.Join(strings.Fields(a["house_number"]+" "+a["road"]), " "))
	city := firstNonEmpty(a["city"], a["town"], a["village"], a["suburb"])
	parts := []string{}
	for _, part := range []string{street, city} {
		if part != "" {
			parts = append(parts, part)
		}
	}
	return strings.Join(parts, ", ")
}
