// Package clients contains one file per external API. This file holds only
// the plumbing they share: the HTTP helper that times and records each call,
// the error types, and the POI shape returned by both place providers.
package clients

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const userAgent = "TravelAgencyStudentProject/1.0 (university coursework)"

// CallRecord describes one outgoing API call. The services layer turns it
// into a row of the api_call_logs table.
type CallRecord struct {
	APIName    string
	ClientFile string
	Endpoint   string // URL without query string, so API keys are never stored
	Params     string // human-readable inputs, without secrets
	StatusCode int
	Duration   time.Duration
	Err        error
}

// Recorder receives a CallRecord after every external call.
type Recorder interface {
	RecordCall(ctx context.Context, rec CallRecord)
}

// NopRecorder discards records. It is useful in tests.
type NopRecorder struct{}

// RecordCall implements Recorder.
func (NopRecorder) RecordCall(context.Context, CallRecord) {}

type triggerKey struct{}

// WithTrigger tags ctx with the user action that caused the API calls made
// with it (for example "trip_search"). The tag ends up in api_call_logs.
func WithTrigger(ctx context.Context, trigger string) context.Context {
	return context.WithValue(ctx, triggerKey{}, trigger)
}

// TriggerFrom returns the tag set by WithTrigger, or "unknown".
func TriggerFrom(ctx context.Context) string {
	if v, ok := ctx.Value(triggerKey{}).(string); ok && v != "" {
		return v
	}
	return "unknown"
}

// ErrNoMatch is wrapped by lookups that worked but found nothing (for example
// a city name no geocoder knows).
var ErrNoMatch = errors.New("no match")

// MissingKeyError is returned by a client whose API key is not configured.
type MissingKeyError struct {
	API    string
	EnvVar string
}

func (e *MissingKeyError) Error() string {
	return fmt.Sprintf("%s is not configured: set %s in backend/.env and restart the server", e.API, e.EnvVar)
}

// IsMissingKey reports whether err is (or wraps) a MissingKeyError.
func IsMissingKey(err error) bool {
	var mk *MissingKeyError
	return errors.As(err, &mk)
}

// HTTPStatusError is returned when an API answers with a 4xx or 5xx status.
type HTTPStatusError struct {
	API    string
	Status int
	Body   string
}

func (e *HTTPStatusError) Error() string {
	if e.Body == "" {
		return fmt.Sprintf("%s answered HTTP %d", e.API, e.Status)
	}
	return fmt.Sprintf("%s answered HTTP %d: %s", e.API, e.Status, e.Body)
}

// POI is a hotel or an activity as returned by Overpass or Nominatim.
type POI struct {
	SourceAPI    string
	ExternalID   string
	OSMRef       string // "node/123": lets us spot the same OSM object coming from two APIs
	Name         string
	Category     string
	Address      string
	Lat          float64
	Lon          float64
	Stars        int
	Website      string
	Phone        string
	Email        string
	OpeningHours string
	Description  string
}

// GeocodeResult is a city resolved to coordinates.
type GeocodeResult struct {
	Name     string
	Country  string
	Lat      float64
	Lon      float64
	Timezone string
	Source   string
}

// callSpec identifies a call for the Recorder.
type callSpec struct {
	api      string
	file     string
	endpoint string
	params   string
	maxBytes int64
}

const defaultMaxBytes = 8 << 20 // 8 MiB

// doRequest sends req, reads the body, and reports the call to rec.
// For 4xx/5xx answers it returns the body together with an *HTTPStatusError,
// so callers can still read an error payload.
func doRequest(ctx context.Context, hc *http.Client, req *http.Request, rec Recorder, spec callSpec) ([]byte, int, error) {
	if req.Header.Get("User-Agent") == "" {
		req.Header.Set("User-Agent", userAgent)
	}
	limit := spec.maxBytes
	if limit <= 0 {
		limit = defaultMaxBytes
	}

	start := time.Now()
	var (
		body   []byte
		status int
	)
	resp, err := hc.Do(req.WithContext(ctx))
	if err == nil {
		status = resp.StatusCode
		body, err = io.ReadAll(io.LimitReader(resp.Body, limit))
		resp.Body.Close()
		if err == nil && status >= 400 {
			err = &HTTPStatusError{API: spec.api, Status: status, Body: errorBody(body)}
		}
	}
	if err != nil {
		err = cleanTransportError(spec, err)
	}

	rec.RecordCall(ctx, CallRecord{
		APIName:    spec.api,
		ClientFile: spec.file,
		Endpoint:   spec.endpoint,
		Params:     spec.params,
		StatusCode: status,
		Duration:   time.Since(start),
		Err:        err,
	})
	return body, status, err
}

// getJSON performs a GET and decodes a JSON answer into out.
func getJSON(ctx context.Context, hc *http.Client, rec Recorder, spec callSpec, fullURL string, out any) error {
	req, err := http.NewRequest(http.MethodGet, fullURL, nil)
	if err != nil {
		return fmt.Errorf("%s: build request: %w", spec.api, err)
	}
	req.Header.Set("Accept", "application/json")
	body, _, err := doRequest(ctx, hc, req, rec, spec)
	if err != nil {
		return err
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("%s: unexpected response format: %w", spec.api, err)
	}
	return nil
}

// cleanTransportError rewrites network errors so they never contain the full
// request URL (which may carry an API key) and so timeouts read clearly.
func cleanTransportError(spec callSpec, err error) error {
	var statusErr *HTTPStatusError
	if errors.As(err, &statusErr) {
		return err
	}
	if isTimeout(err) {
		return fmt.Errorf("%s timed out (%s)", spec.api, spec.endpoint)
	}
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		return fmt.Errorf("%s request failed (%s): %v", spec.api, spec.endpoint, urlErr.Err)
	}
	return fmt.Errorf("%s request failed: %w", spec.api, err)
}

func isTimeout(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var netErr net.Error
	return errors.As(err, &netErr) && netErr.Timeout()
}

// errorBody keeps the start of an error answer for the message, unless it is
// an HTML page (a proxy's "504 Gateway Time-out" page, for example): its
// markup would only clutter the message shown to the user.
func errorBody(body []byte) string {
	text := strings.TrimSpace(string(body))
	if strings.HasPrefix(text, "<") {
		return ""
	}
	return snippet(body, 200)
}

func snippet(body []byte, max int) string {
	s := strings.Join(strings.Fields(string(body)), " ")
	if len(s) > max {
		return s[:max] + "..."
	}
	return s
}

// RouteModes lists the travel modes the route estimator accepts.
var RouteModes = []string{"drive", "transit", "walk", "bicycle"}

// Average door-to-door speeds used to estimate a travel time from a distance
// (km/h), and the factor from straight line to real road length.
var (
	travelSpeedKmh = map[string]float64{"walk": 4.5, "bicycle": 14, "drive": 28, "transit": 18}
	detourFactor   = 1.3
)

// EstimateTravel estimates the road distance (metres) and the travel time
// (seconds) between two points from their straight-line distance.
func EstimateTravel(fromLat, fromLon, toLat, toLon float64, mode string) (distanceM, durationS float64) {
	distanceM = HaversineMeters(fromLat, fromLon, toLat, toLon) * detourFactor
	speed, ok := travelSpeedKmh[mode]
	if !ok {
		speed = travelSpeedKmh["walk"]
	}
	return distanceM, distanceM / (speed * 1000 / 3600)
}

func formatCoord(v float64) string { return strconv.FormatFloat(v, 'f', 6, 64) }

// HaversineMeters returns the great-circle distance between two coordinates.
func HaversineMeters(lat1, lon1, lat2, lon2 float64) float64 {
	const earthRadius = 6371000.0
	toRad := func(deg float64) float64 { return deg * math.Pi / 180 }
	dLat := toRad(lat2 - lat1)
	dLon := toRad(lon2 - lon1)
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(toRad(lat1))*math.Cos(toRad(lat2))*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * earthRadius * math.Asin(math.Sqrt(a))
}

// parseStars reads an OSM "stars" tag such as "4", "4S" or "4.5".
func parseStars(raw string) int {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if d := raw[0]; d >= '1' && d <= '7' {
		stars := int(d - '0')
		if stars > 5 {
			stars = 5
		}
		return stars
	}
	return 0
}

// firstNonEmpty returns the first value that is not blank, trimmed.
func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v = strings.TrimSpace(v); v != "" {
			return v
		}
	}
	return ""
}
