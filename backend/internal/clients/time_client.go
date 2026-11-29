package clients

// Time client: TimeAPI.io. No API key.
//
//	LocalTime  lat/lon -> time zone name, current local time, UTC offset
//	  primary:  GET timeapi.io/api/v1/timezone/coordinate
//	  fallback: GET api.open-meteo.com/v1/forecast?timezone=auto, which returns
//	            the zone name and UTC offset for a coordinate; the local time is
//	            then computed from the server clock.

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"time"
)

const (
	timeFile        = "time_client.go"
	timeAPIEndpoint = "https://timeapi.io/api/v1/timezone/coordinate"
)

// LocalTime is the current time at a destination.
type LocalTime struct {
	Timezone         string `json:"timezone"`
	LocalTime        string `json:"local_time"` // "2026-11-29T07:28:59"
	UTCOffsetSeconds int    `json:"utc_offset_seconds"`
	UTCOffset        string `json:"utc_offset"` // "+01:00"
	DayOfWeek        string `json:"day_of_week"`
	DSTActive        bool   `json:"dst_active"`
	Source           string `json:"source"`
}

// TimeClient talks to TimeAPI.io, with Open-Meteo as a fallback.
type TimeClient struct {
	http *http.Client
	rec  Recorder
}

// NewTimeClient builds the client.
func NewTimeClient(rec Recorder) *TimeClient {
	return &TimeClient{http: &http.Client{Timeout: 8 * time.Second}, rec: rec}
}

type timeAPIResponse struct {
	Timezone         string `json:"timezone"`
	UTCOffsetSeconds int    `json:"current_utc_offset_seconds"`
	DSTActive        bool   `json:"dst_active"`
	LocalTime        string `json:"local_time"`
	DayOfWeek        string `json:"day_of_week"`
}

// LocalTime returns the current local time at a coordinate.
func (c *TimeClient) LocalTime(ctx context.Context, lat, lon float64) (*LocalTime, error) {
	q := url.Values{}
	q.Set("latitude", formatCoord(lat))
	q.Set("longitude", formatCoord(lon))

	var payload timeAPIResponse
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      "TimeAPI.io",
		file:     timeFile,
		endpoint: timeAPIEndpoint,
		params:   fmt.Sprintf("latitude=%s longitude=%s", formatCoord(lat), formatCoord(lon)),
	}, timeAPIEndpoint+"?"+q.Encode(), &payload)
	if err != nil || payload.Timezone == "" {
		fallback, errFallback := c.localTimeFromOpenMeteo(ctx, lat, lon)
		if errFallback != nil {
			if err == nil {
				err = fmt.Errorf("TimeAPI.io returned no time zone")
			}
			return nil, fmt.Errorf("%v; fallback also failed: %v", err, errFallback)
		}
		return fallback, nil
	}

	// local_time looks like "2026-11-29T07:28:59.354524+01:00"; keep the
	// wall-clock part, which is what the user reads.
	local := payload.LocalTime
	if len(local) >= 19 {
		local = local[:19]
	}
	return &LocalTime{
		Timezone:         payload.Timezone,
		LocalTime:        local,
		UTCOffsetSeconds: payload.UTCOffsetSeconds,
		UTCOffset:        formatUTCOffset(payload.UTCOffsetSeconds),
		DayOfWeek:        payload.DayOfWeek,
		DSTActive:        payload.DSTActive,
		Source:           "timeapi.io",
	}, nil
}

type openMeteoTimezoneResponse struct {
	Timezone         string `json:"timezone"`
	UTCOffsetSeconds int    `json:"utc_offset_seconds"`
}

func (c *TimeClient) localTimeFromOpenMeteo(ctx context.Context, lat, lon float64) (*LocalTime, error) {
	q := url.Values{}
	q.Set("latitude", formatCoord(lat))
	q.Set("longitude", formatCoord(lon))
	q.Set("timezone", "auto")
	q.Set("forecast_days", "1")
	q.Set("daily", "weathercode")

	var payload openMeteoTimezoneResponse
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      "Open-Meteo Timezone",
		file:     timeFile,
		endpoint: openMeteoForecast,
		params:   fmt.Sprintf("latitude=%s longitude=%s timezone=auto (fallback for TimeAPI.io)", formatCoord(lat), formatCoord(lon)),
	}, openMeteoForecast+"?"+q.Encode(), &payload)
	if err != nil {
		return nil, err
	}
	if payload.Timezone == "" {
		return nil, fmt.Errorf("Open-Meteo returned no time zone")
	}

	local := time.Now().UTC().Add(time.Duration(payload.UTCOffsetSeconds) * time.Second)
	return &LocalTime{
		Timezone:         payload.Timezone,
		LocalTime:        local.Format("2006-01-02T15:04:05"),
		UTCOffsetSeconds: payload.UTCOffsetSeconds,
		UTCOffset:        formatUTCOffset(payload.UTCOffsetSeconds),
		DayOfWeek:        local.Weekday().String(),
		Source:           "open-meteo",
	}, nil
}

// formatUTCOffset renders an offset in seconds as "+05:30".
func formatUTCOffset(seconds int) string {
	sign := "+"
	if seconds < 0 {
		sign = "-"
		seconds = -seconds
	}
	return fmt.Sprintf("%s%02d:%02d", sign, seconds/3600, (seconds%3600)/60)
}
