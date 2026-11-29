package clients

// Weather client: Open-Meteo. No API key.
//
//	TripWeather  lat/lon + trip dates -> weather for the stay
//	  - trip starts within the 16-day forecast window:
//	      GET api.open-meteo.com/v1/forecast   daily summaries + hourly forecast
//	  - trip starts later:
//	      GET archive-api.open-meteo.com/v1/archive   the same days of a previous
//	      year, averaged and labelled "historical average" (never shown as a forecast)
//	GeocodeCity  city name -> lat/lon   (geocoding-api.open-meteo.com)
//	  Used only when GEOAPIFY_API_KEY is missing, so the app works with no key.

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"time"
)

const (
	weatherFile        = "weather_client.go"
	openMeteoForecast  = "https://api.open-meteo.com/v1/forecast"
	openMeteoArchive   = "https://archive-api.open-meteo.com/v1/archive"
	openMeteoGeocoding = "https://geocoding-api.open-meteo.com/v1/search"
	isoDate            = "2006-01-02"

	// ForecastHorizonDays is how many days Open-Meteo forecasts, today included.
	ForecastHorizonDays = 16
	// The archive lags a few days behind the present.
	archiveDelayDays = 6
)

// Weather report modes.
const (
	WeatherModeForecast   = "forecast"
	WeatherModeHistorical = "historical_average"
)

// DailyWeather is one day of forecast or of archive data.
type DailyWeather struct {
	Date          string   `json:"date"`
	WeatherCode   int      `json:"weather_code"`
	Summary       string   `json:"summary"`
	TempMax       *float64 `json:"temp_max"`
	TempMin       *float64 `json:"temp_min"`
	PrecipSumMM   *float64 `json:"precip_sum_mm"`
	PrecipProbMax *float64 `json:"precip_prob_max"`
}

// HourlyWeather is one hour of forecast.
type HourlyWeather struct {
	Time        string   `json:"time"` // local time of the destination, "2026-12-01T14:00"
	Temp        *float64 `json:"temp"`
	PrecipProb  *float64 `json:"precip_prob"`
	WeatherCode int      `json:"weather_code"`
	Summary     string   `json:"summary"`
}

// SeasonalAverage summarises archive data for the trip's days in a past year.
type SeasonalAverage struct {
	ReferenceStart string  `json:"reference_start"`
	ReferenceEnd   string  `json:"reference_end"`
	DaysSampled    int     `json:"days_sampled"`
	AvgTempMax     float64 `json:"avg_temp_max"`
	AvgTempMin     float64 `json:"avg_temp_min"`
	TotalPrecipMM  float64 `json:"total_precip_mm"`
	RainyDays      int     `json:"rainy_days"`
}

// WeatherReport is the weather section of a trip search.
type WeatherReport struct {
	Mode     string           `json:"mode"` // forecast | historical_average
	Label    string           `json:"label"`
	Notice   string           `json:"notice"`
	Timezone string           `json:"timezone"`
	Daily    []DailyWeather   `json:"daily"`
	Hourly   []HourlyWeather  `json:"hourly"`
	Average  *SeasonalAverage `json:"average"`
}

// WeatherClient talks to the Open-Meteo services.
type WeatherClient struct {
	http *http.Client
	rec  Recorder
}

// NewWeatherClient builds the client.
func NewWeatherClient(rec Recorder) *WeatherClient {
	return &WeatherClient{http: &http.Client{Timeout: 15 * time.Second}, rec: rec}
}

// TripWeather returns the weather for a stay. today, checkIn and checkOut are
// dates at midnight UTC.
func (c *WeatherClient) TripWeather(ctx context.Context, lat, lon float64, checkIn, checkOut, today time.Time) (*WeatherReport, error) {
	lastForecastDay := today.AddDate(0, 0, ForecastHorizonDays-1)

	if checkIn.After(lastForecastDay) {
		return c.historicalAverage(ctx, lat, lon, checkIn, checkOut, today)
	}

	end := checkOut
	notice := ""
	if end.After(lastForecastDay) {
		end = lastForecastDay
		notice = fmt.Sprintf("Forecasts stop %d days ahead: days after %s are not shown yet.",
			ForecastHorizonDays, lastForecastDay.Format(isoDate))
	}

	report, err := c.forecast(ctx, lat, lon, checkIn, end)
	if err != nil {
		// The forecast window is computed with the server's date; at the edge
		// of the window the destination's date can differ. Fall back to the
		// archive rather than failing the whole weather section.
		fallback, errArchive := c.historicalAverage(ctx, lat, lon, checkIn, checkOut, today)
		if errArchive != nil {
			return nil, err
		}
		return fallback, nil
	}
	report.Notice = notice
	return report, nil
}

type openMeteoResponse struct {
	Timezone string `json:"timezone"`
	Daily    struct {
		Time          []string   `json:"time"`
		WeatherCode   []*float64 `json:"weathercode"`
		TempMax       []*float64 `json:"temperature_2m_max"`
		TempMin       []*float64 `json:"temperature_2m_min"`
		PrecipSum     []*float64 `json:"precipitation_sum"`
		PrecipProbMax []*float64 `json:"precipitation_probability_max"`
	} `json:"daily"`
	Hourly struct {
		Time        []string   `json:"time"`
		Temp        []*float64 `json:"temperature_2m"`
		PrecipProb  []*float64 `json:"precipitation_probability"`
		WeatherCode []*float64 `json:"weathercode"`
	} `json:"hourly"`
}

// forecast calls the Forecast API for daily summaries and hourly values.
func (c *WeatherClient) forecast(ctx context.Context, lat, lon float64, start, end time.Time) (*WeatherReport, error) {
	q := url.Values{}
	q.Set("latitude", formatCoord(lat))
	q.Set("longitude", formatCoord(lon))
	q.Set("daily", "weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max")
	q.Set("hourly", "temperature_2m,precipitation_probability,weathercode")
	q.Set("timezone", "auto")
	q.Set("start_date", start.Format(isoDate))
	q.Set("end_date", end.Format(isoDate))

	var payload openMeteoResponse
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      "Open-Meteo Forecast",
		file:     weatherFile,
		endpoint: openMeteoForecast,
		params: fmt.Sprintf("lat=%s lon=%s start=%s end=%s daily+hourly timezone=auto",
			formatCoord(lat), formatCoord(lon), start.Format(isoDate), end.Format(isoDate)),
	}, openMeteoForecast+"?"+q.Encode(), &payload)
	if err != nil {
		return nil, err
	}

	report := &WeatherReport{
		Mode:     WeatherModeForecast,
		Label:    "Forecast (Open-Meteo)",
		Timezone: payload.Timezone,
		Daily:    toDaily(&payload),
		Hourly:   make([]HourlyWeather, 0, len(payload.Hourly.Time)),
	}
	for i, t := range payload.Hourly.Time {
		code := intAt(payload.Hourly.WeatherCode, i)
		report.Hourly = append(report.Hourly, HourlyWeather{
			Time:        t,
			Temp:        at(payload.Hourly.Temp, i),
			PrecipProb:  at(payload.Hourly.PrecipProb, i),
			WeatherCode: code,
			Summary:     DescribeWeatherCode(code),
		})
	}
	return report, nil
}

// historicalAverage calls the Archive API for the trip's days in the most
// recent past year that is fully available, and averages them.
func (c *WeatherClient) historicalAverage(ctx context.Context, lat, lon float64, checkIn, checkOut, today time.Time) (*WeatherReport, error) {
	latestArchived := today.AddDate(0, 0, -archiveDelayDays)
	refStart, refEnd := checkIn, checkOut
	for refEnd.After(latestArchived) {
		refStart = refStart.AddDate(-1, 0, 0)
		refEnd = refEnd.AddDate(-1, 0, 0)
	}

	q := url.Values{}
	q.Set("latitude", formatCoord(lat))
	q.Set("longitude", formatCoord(lon))
	q.Set("daily", "weathercode,temperature_2m_max,temperature_2m_min,precipitation_sum")
	q.Set("timezone", "auto")
	q.Set("start_date", refStart.Format(isoDate))
	q.Set("end_date", refEnd.Format(isoDate))

	var payload openMeteoResponse
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      "Open-Meteo Archive",
		file:     weatherFile,
		endpoint: openMeteoArchive,
		params: fmt.Sprintf("lat=%s lon=%s start=%s end=%s daily (reference year for %s)",
			formatCoord(lat), formatCoord(lon), refStart.Format(isoDate), refEnd.Format(isoDate), checkIn.Format("January 2006")),
	}, openMeteoArchive+"?"+q.Encode(), &payload)
	if err != nil {
		return nil, err
	}

	daily := toDaily(&payload)
	avg := &SeasonalAverage{ReferenceStart: refStart.Format(isoDate), ReferenceEnd: refEnd.Format(isoDate)}
	var sumMax, sumMin float64
	var nMax, nMin int
	for _, d := range daily {
		if d.TempMax != nil {
			sumMax += *d.TempMax
			nMax++
		}
		if d.TempMin != nil {
			sumMin += *d.TempMin
			nMin++
		}
		if d.PrecipSumMM != nil {
			avg.TotalPrecipMM += *d.PrecipSumMM
			if *d.PrecipSumMM >= 1 {
				avg.RainyDays++
			}
		}
	}
	if nMax == 0 || nMin == 0 {
		return nil, fmt.Errorf("Open-Meteo Archive has no data for %s to %s", avg.ReferenceStart, avg.ReferenceEnd)
	}
	avg.DaysSampled = nMax
	avg.AvgTempMax = round1(sumMax / float64(nMax))
	avg.AvgTempMin = round1(sumMin / float64(nMin))
	avg.TotalPrecipMM = round1(avg.TotalPrecipMM)

	return &WeatherReport{
		Mode:  WeatherModeHistorical,
		Label: fmt.Sprintf("Historical average for %s (Open-Meteo Archive, same days in %d)", checkIn.Format("January"), refStart.Year()),
		Notice: fmt.Sprintf("This trip starts more than %d days from now, beyond the forecast limit. "+
			"These figures are what was measured on the same days in %d, not a forecast.", ForecastHorizonDays, refStart.Year()),
		Timezone: payload.Timezone,
		Daily:    daily,
		Hourly:   []HourlyWeather{},
		Average:  avg,
	}, nil
}

func toDaily(payload *openMeteoResponse) []DailyWeather {
	days := make([]DailyWeather, 0, len(payload.Daily.Time))
	for i, date := range payload.Daily.Time {
		code := intAt(payload.Daily.WeatherCode, i)
		days = append(days, DailyWeather{
			Date:          date,
			WeatherCode:   code,
			Summary:       DescribeWeatherCode(code),
			TempMax:       at(payload.Daily.TempMax, i),
			TempMin:       at(payload.Daily.TempMin, i),
			PrecipSumMM:   at(payload.Daily.PrecipSum, i),
			PrecipProbMax: at(payload.Daily.PrecipProbMax, i),
		})
	}
	return days
}

// at returns values[i], or nil when the API sent fewer values or a null.
func at(values []*float64, i int) *float64 {
	if i < len(values) {
		return values[i]
	}
	return nil
}

func intAt(values []*float64, i int) int {
	if v := at(values, i); v != nil {
		return int(*v)
	}
	return -1
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }

// DescribeWeatherCode translates a WMO weather code into words.
func DescribeWeatherCode(code int) string {
	switch {
	case code == 0:
		return "Clear sky"
	case code == 1:
		return "Mainly clear"
	case code == 2:
		return "Partly cloudy"
	case code == 3:
		return "Overcast"
	case code == 45 || code == 48:
		return "Fog"
	case code >= 51 && code <= 57:
		return "Drizzle"
	case code >= 61 && code <= 67:
		return "Rain"
	case code >= 71 && code <= 77:
		return "Snow"
	case code >= 80 && code <= 82:
		return "Rain showers"
	case code == 85 || code == 86:
		return "Snow showers"
	case code >= 95:
		return "Thunderstorm"
	default:
		return "Unknown"
	}
}

// ---------------------------------------------------------------------------
// Open-Meteo Geocoding (fallback when Geoapify has no key)
// ---------------------------------------------------------------------------

type openMeteoGeocodeResponse struct {
	Results []struct {
		Name      string  `json:"name"`
		Country   string  `json:"country"`
		Latitude  float64 `json:"latitude"`
		Longitude float64 `json:"longitude"`
		Timezone  string  `json:"timezone"`
	} `json:"results"`
}

// GeocodeCity resolves a city name with the Open-Meteo Geocoding API.
func (c *WeatherClient) GeocodeCity(ctx context.Context, city string) (*GeocodeResult, error) {
	q := url.Values{}
	q.Set("name", city)
	q.Set("count", "1")
	q.Set("language", "en")
	q.Set("format", "json")

	var payload openMeteoGeocodeResponse
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      "Open-Meteo Geocoding",
		file:     weatherFile,
		endpoint: openMeteoGeocoding,
		params:   fmt.Sprintf("name=%q count=1 (fallback: no Geoapify key)", city),
	}, openMeteoGeocoding+"?"+q.Encode(), &payload)
	if err != nil {
		return nil, err
	}
	if len(payload.Results) == 0 {
		return nil, fmt.Errorf("Open-Meteo Geocoding found no city matching %q: %w", city, ErrNoMatch)
	}
	r := payload.Results[0]
	return &GeocodeResult{
		Name:     r.Name,
		Country:  r.Country,
		Lat:      r.Latitude,
		Lon:      r.Longitude,
		Timezone: r.Timezone,
		Source:   "open-meteo",
	}, nil
}
