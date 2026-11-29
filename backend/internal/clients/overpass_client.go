package clients

// Overpass client: reads OpenStreetMap directly with Overpass QL. No API key.
//
//	FetchHotels      tourism=hotel                         around a point
//	FetchActivities  tourism=attraction | tourism=museum |
//	                 amenity=restaurant | leisure=park     around a point
//
// The public Overpass servers are shared and often busy, so this client:
//   - sets a server-side limit in the query itself ([timeout:25]);
//   - sets a client-side limit per attempt (30 s);
//   - tries the next endpoint of the list when one times out or answers
//     429 / 5xx, and reports every failure if all of them fail;
//   - stops as soon as the caller's context ends. The trip orchestrator gives
//     a whole lookup a time budget (see overpassContext in
//     services/trip_orchestrator.go), so a search never waits on every mirror.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	overpassAPIName        = "Overpass API"
	overpassFile           = "overpass_client.go"
	overpassQueryTimeoutS  = 25
	overpassAttemptTimeout = 30 * time.Second
	overpassMaxHotels      = 60
	overpassMaxActivities  = 50
)

// ActivityCategories lists the activity filters the UI offers.
var ActivityCategories = []string{"attraction", "museum", "restaurant", "park"}

// overpassSelectors maps an activity category to its OpenStreetMap tag filter.
var overpassSelectors = map[string]string{
	"attraction": `["tourism"="attraction"]`,
	"museum":     `["tourism"="museum"]`,
	"restaurant": `["amenity"="restaurant"]`,
	"park":       `["leisure"="park"]`,
}

// OverpassClient queries one of several interchangeable Overpass endpoints.
type OverpassClient struct {
	endpoints []string
	http      *http.Client
	rec       Recorder
}

// NewOverpassClient builds the client. endpoints are tried in order.
func NewOverpassClient(endpoints []string, rec Recorder) *OverpassClient {
	return &OverpassClient{
		endpoints: endpoints,
		// The per-attempt deadline is set with a context in run().
		http: &http.Client{},
		rec:  rec,
	}
}

type overpassResponse struct {
	Remark   string `json:"remark"`
	Elements []struct {
		Type   string  `json:"type"`
		ID     int64   `json:"id"`
		Lat    float64 `json:"lat"`
		Lon    float64 `json:"lon"`
		Center *struct {
			Lat float64 `json:"lat"`
			Lon float64 `json:"lon"`
		} `json:"center"`
		Tags map[string]string `json:"tags"`
	} `json:"elements"`
}

// FetchHotels returns the named hotels within radiusM metres of a point.
// minStars > 0 adds a filter on the OSM "stars" tag to the query.
func (c *OverpassClient) FetchHotels(ctx context.Context, lat, lon float64, radiusM, minStars int) ([]POI, error) {
	selector := `["tourism"="hotel"]`
	if minStars > 0 {
		// The stars tag holds values such as "4", "4S" or "4.5".
		selector += fmt.Sprintf(`["stars"~"^[%d-9]"]`, minStars)
	}
	query := buildAroundQuery(selector, lat, lon, radiusM, overpassMaxHotels)
	params := fmt.Sprintf("tourism=hotel around:%d,%s,%s min_stars=%d", radiusM, formatCoord(lat), formatCoord(lon), minStars)
	return c.run(ctx, query, params, "hotel")
}

// FetchActivities returns the named points of interest of one category
// within radiusM metres of a point.
func (c *OverpassClient) FetchActivities(ctx context.Context, lat, lon float64, radiusM int, category string) ([]POI, error) {
	selector, ok := overpassSelectors[category]
	if !ok {
		return nil, fmt.Errorf("Overpass: unsupported category %q", category)
	}
	query := buildAroundQuery(selector, lat, lon, radiusM, overpassMaxActivities)
	params := fmt.Sprintf("%s around:%d,%s,%s", selector, radiusM, formatCoord(lat), formatCoord(lon))
	return c.run(ctx, query, params, category)
}

// buildAroundQuery writes the Overpass QL for "named objects matching selector
// within radius of a point". nwr = nodes, ways and relations; "out center"
// gives ways and relations a single coordinate.
func buildAroundQuery(selector string, lat, lon float64, radiusM, limit int) string {
	return fmt.Sprintf(`[out:json][timeout:%d];
nwr%s["name"](around:%d,%s,%s);
out center tags %d;`, overpassQueryTimeoutS, selector, radiusM, formatCoord(lat), formatCoord(lon), limit)
}

// run sends the query to each endpoint until one answers.
func (c *OverpassClient) run(ctx context.Context, query, params, category string) ([]POI, error) {
	if len(c.endpoints) == 0 {
		return nil, errors.New("Overpass: no endpoint configured (OVERPASS_URLS is empty)")
	}

	var failures []string
	for _, endpoint := range c.endpoints {
		payload, err := c.attempt(ctx, endpoint, query, params)
		if err == nil {
			return toPOIs(payload, category), nil
		}
		failures = append(failures, err.Error())
		if ctx.Err() != nil {
			break // the caller gave up; do not keep trying mirrors
		}
	}
	return nil, fmt.Errorf("Overpass: every endpoint failed: %s", strings.Join(failures, " | "))
}

func (c *OverpassClient) attempt(ctx context.Context, endpoint, query, params string) (*overpassResponse, error) {
	attemptCtx, cancel := context.WithTimeout(ctx, overpassAttemptTimeout)
	defer cancel()

	form := url.Values{"data": {query}}
	req, err := http.NewRequest(http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, fmt.Errorf("Overpass: build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	body, _, err := doRequest(attemptCtx, c.http, req, c.rec, callSpec{
		api:      overpassAPIName,
		file:     overpassFile,
		endpoint: endpoint,
		params:   params,
		maxBytes: 16 << 20,
	})
	if err != nil {
		return nil, err
	}

	var payload overpassResponse
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("Overpass (%s): unexpected response format", endpoint)
	}
	// A query that hits [timeout:N] still answers HTTP 200, with a remark.
	if len(payload.Elements) == 0 && strings.Contains(payload.Remark, "runtime error") {
		return nil, fmt.Errorf("Overpass (%s): %s", endpoint, payload.Remark)
	}
	return &payload, nil
}

func toPOIs(payload *overpassResponse, category string) []POI {
	pois := make([]POI, 0, len(payload.Elements))
	for _, el := range payload.Elements {
		lat, lon := el.Lat, el.Lon
		if el.Center != nil {
			lat, lon = el.Center.Lat, el.Center.Lon
		}
		name := strings.TrimSpace(el.Tags["name"])
		if name == "" || (lat == 0 && lon == 0) {
			continue
		}
		ref := el.Type + "/" + strconv.FormatInt(el.ID, 10)
		pois = append(pois, POI{
			SourceAPI:    "overpass",
			ExternalID:   ref,
			OSMRef:       ref,
			Name:         name,
			Category:     category,
			Address:      osmAddress(el.Tags),
			Lat:          lat,
			Lon:          lon,
			Stars:        parseStars(el.Tags["stars"]),
			Website:      firstNonEmpty(el.Tags["website"], el.Tags["contact:website"], el.Tags["url"]),
			Phone:        firstNonEmpty(el.Tags["phone"], el.Tags["contact:phone"]),
			Email:        firstNonEmpty(el.Tags["email"], el.Tags["contact:email"]),
			OpeningHours: el.Tags["opening_hours"],
			Description:  firstNonEmpty(el.Tags["description:en"], el.Tags["description"]),
		})
	}
	return pois
}

// osmAddress joins the addr:* tags into one line.
func osmAddress(tags map[string]string) string {
	street := strings.TrimSpace(tags["addr:housenumber"] + " " + tags["addr:street"])
	city := strings.TrimSpace(tags["addr:postcode"] + " " + tags["addr:city"])
	var parts []string
	for _, p := range []string{street, city} {
		if p != "" {
			parts = append(parts, p)
		}
	}
	return strings.Join(parts, ", ")
}
