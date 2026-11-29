package clients

// Flight client: AviationStack (key AVIATIONSTACK_API_KEY), with OpenSky
// Network (no key) as the fallback for live status.
//
//	StatusByFlightNumber  "AF1234"            -> status, times, gates, live position
//	    AviationStack GET /v1/flights?flight_iata=...
//	    fallback: OpenSky GET /api/states/all, matched on the ICAO callsign
//	    (live position only: OpenSky has no schedule data)
//	StatusByAirport       "CDG" + direction   -> departures or arrivals board
//	    AviationStack GET /v1/flights?dep_iata=... | arr_iata=...
//	SearchFlights         origin, destination, departure date, optional return date
//	    AviationStack GET /v1/flightsFuture (dates more than 7 days ahead, paid plans)
//	    otherwise / on refusal: GET /v1/flights?dep_iata=..&arr_iata=.. (today's flights
//	    on the route, labelled as such)
//
// There is no demo mode and no invented flight: without a key, the functions
// that need AviationStack return a MissingKeyError that names the variable.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"travelagency/internal/messages"
)

const (
	aviationAPIName = "AviationStack"
	flightFile      = "flight_client.go"
	openSkyAPIName  = "OpenSky Network"
	openSkyEndpoint = "https://opensky-network.org/api/states/all"
)

var (
	iataAirportPattern = regexp.MustCompile(`^[A-Z]{3}$`)
	icaoFlightPattern  = regexp.MustCompile(`^([A-Z]{3})(\d{1,4}[A-Z]?)$`)
	iataFlightPattern  = regexp.MustCompile(`^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$`)
)

// airlineICAO maps IATA airline codes to ICAO codes and names. OpenSky
// identifies flights by ICAO callsign ("AFR1234"), passengers by IATA flight
// number ("AF1234"); this reference table converts one into the other.
var airlineICAO = map[string][2]string{
	"AF": {"AFR", "Air France"}, "AH": {"DAH", "Air Algérie"}, "SF": {"DTH", "Tassili Airlines"},
	"BA": {"BAW", "British Airways"}, "LH": {"DLH", "Lufthansa"}, "KL": {"KLM", "KLM"},
	"IB": {"IBE", "Iberia"}, "AZ": {"ITY", "ITA Airways"}, "LX": {"SWR", "Swiss"},
	"OS": {"AUA", "Austrian Airlines"}, "SN": {"BEL", "Brussels Airlines"}, "TP": {"TAP", "TAP Air Portugal"},
	"U2": {"EZY", "easyJet"}, "FR": {"RYR", "Ryanair"}, "VY": {"VLG", "Vueling"},
	"TO": {"TVF", "Transavia France"}, "HV": {"TRA", "Transavia"}, "W6": {"WZZ", "Wizz Air"},
	"EW": {"EWG", "Eurowings"}, "V7": {"VOE", "Volotea"}, "UX": {"AEA", "Air Europa"},
	"SK": {"SAS", "SAS"}, "AY": {"FIN", "Finnair"}, "EI": {"EIN", "Aer Lingus"},
	"LO": {"LOT", "LOT Polish Airlines"}, "A3": {"AEE", "Aegean Airlines"},
	"TK": {"THY", "Turkish Airlines"}, "PC": {"PGT", "Pegasus Airlines"},
	"AT": {"RAM", "Royal Air Maroc"}, "TU": {"TAR", "Tunisair"}, "BJ": {"LBT", "Nouvelair"},
	"MS": {"MSR", "EgyptAir"}, "ET": {"ETH", "Ethiopian Airlines"},
	"EK": {"UAE", "Emirates"}, "QR": {"QTR", "Qatar Airways"}, "EY": {"ETD", "Etihad Airways"},
	"SV": {"SVA", "Saudia"}, "RJ": {"RJA", "Royal Jordanian"}, "ME": {"MEA", "Middle East Airlines"},
	"KU": {"KAC", "Kuwait Airways"}, "WY": {"OMA", "Oman Air"}, "GF": {"GFA", "Gulf Air"},
	"AA": {"AAL", "American Airlines"}, "DL": {"DAL", "Delta Air Lines"}, "UA": {"UAL", "United Airlines"},
	"AC": {"ACA", "Air Canada"}, "WN": {"SWA", "Southwest Airlines"}, "B6": {"JBU", "JetBlue"},
	"AS": {"ASA", "Alaska Airlines"}, "QF": {"QFA", "Qantas"}, "SQ": {"SIA", "Singapore Airlines"},
	"CX": {"CPA", "Cathay Pacific"}, "JL": {"JAL", "Japan Airlines"}, "NH": {"ANA", "All Nippon Airways"},
}

// FlightEndpoint is the departure or arrival side of a flight.
type FlightEndpoint struct {
	Airport   string `json:"airport"`
	IATA      string `json:"iata"`
	Terminal  string `json:"terminal"`
	Gate      string `json:"gate"`
	Scheduled string `json:"scheduled"`
	Estimated string `json:"estimated"`
	Actual    string `json:"actual"`
	DelayMin  *int   `json:"delay_min"`
}

// LivePosition is where an aircraft currently is.
type LivePosition struct {
	Lat           float64 `json:"lat"`
	Lon           float64 `json:"lon"`
	AltitudeM     float64 `json:"altitude_m"`
	SpeedKmh      float64 `json:"speed_kmh"`
	Heading       float64 `json:"heading"`
	OnGround      bool    `json:"on_ground"`
	OriginCountry string  `json:"origin_country"`
	UpdatedAt     string  `json:"updated_at"`
}

// FlightInfo is the status of one flight.
type FlightInfo struct {
	FlightNumber string         `json:"flight_number"`
	Callsign     string         `json:"callsign"`
	Airline      string         `json:"airline"`
	Status       string         `json:"status"`
	FlightDate   string         `json:"flight_date"`
	Departure    FlightEndpoint `json:"departure"`
	Arrival      FlightEndpoint `json:"arrival"`
	Live         *LivePosition  `json:"live"`
}

// FlightStatusResult is the answer to a status lookup.
type FlightStatusResult struct {
	Provider string             `json:"provider"` // aviationstack | opensky
	Notices  []messages.Message `json:"notices"`
	Flights  []FlightInfo       `json:"flights"`
}

// FlightOffer is one flight found by a route search.
type FlightOffer struct {
	FlightNumber  string `json:"flight_number"`
	Airline       string `json:"airline"`
	Origin        string `json:"origin"`
	Destination   string `json:"destination"`
	Date          string `json:"date"`
	DepartureTime string `json:"departure_time"`
	ArrivalTime   string `json:"arrival_time"`
	Status        string `json:"status"`
	Aircraft      string `json:"aircraft"`
}

// FlightSearchResult is the answer to a route search.
type FlightSearchResult struct {
	Provider string             `json:"provider"`
	Notices  []messages.Message `json:"notices"`
	Outbound []FlightOffer      `json:"outbound"`
	Return   []FlightOffer      `json:"return"`
}

// FlightClient talks to AviationStack and OpenSky Network.
type FlightClient struct {
	aviationKey  string
	aviationBase string
	http         *http.Client
	rec          Recorder
}

// NewFlightClient builds the client. aviationBase is the AviationStack base
// URL ("https://api.aviationstack.com/v1"). An empty key is allowed.
func NewFlightClient(aviationKey, aviationBase string, rec Recorder) *FlightClient {
	return &FlightClient{
		aviationKey:  aviationKey,
		aviationBase: strings.TrimRight(aviationBase, "/"),
		http:         &http.Client{Timeout: 25 * time.Second},
		rec:          rec,
	}
}

// Configured reports whether the AviationStack key is set.
func (c *FlightClient) Configured() bool { return c.aviationKey != "" }

func (c *FlightClient) missingKey() error {
	return &MissingKeyError{API: aviationAPIName, EnvVar: "AVIATIONSTACK_API_KEY"}
}

// NormalizeFlightNumber upper-cases a flight number and removes spaces and
// dashes. It returns an error when the result is not a flight number.
func NormalizeFlightNumber(raw string) (string, error) {
	fn := strings.ToUpper(strings.NewReplacer(" ", "", "-", "").Replace(strings.TrimSpace(raw)))
	if !icaoFlightPattern.MatchString(fn) && !iataFlightPattern.MatchString(fn) {
		return "", messages.New("flight.number_invalid", fmt.Sprintf("%q is not a flight number (examples: AF1234, AH1001, BAW123)", raw), "value", raw)
	}
	return fn, nil
}

// NormalizeAirport upper-cases an IATA airport code and checks its shape.
func NormalizeAirport(raw string) (string, error) {
	code := strings.ToUpper(strings.TrimSpace(raw))
	if !iataAirportPattern.MatchString(code) {
		return "", messages.New("airport.invalid", fmt.Sprintf("%q is not an IATA airport code (3 letters, for example ALG, CDG, JFK)", raw), "value", raw)
	}
	return code, nil
}

// ---------------------------------------------------------------------------
// AviationStack
// ---------------------------------------------------------------------------

type aviationEndpoint struct {
	Airport   string `json:"airport"`
	IATA      string `json:"iata"`
	Terminal  string `json:"terminal"`
	Gate      string `json:"gate"`
	Delay     *int   `json:"delay"`
	Scheduled string `json:"scheduled"`
	Estimated string `json:"estimated"`
	Actual    string `json:"actual"`
}

type aviationFlight struct {
	FlightDate   string           `json:"flight_date"`
	FlightStatus string           `json:"flight_status"`
	Departure    aviationEndpoint `json:"departure"`
	Arrival      aviationEndpoint `json:"arrival"`
	Airline      struct {
		Name string `json:"name"`
	} `json:"airline"`
	Flight struct {
		IATA       string          `json:"iata"`
		ICAO       string          `json:"icao"`
		Codeshared json.RawMessage `json:"codeshared"`
	} `json:"flight"`
	Aircraft *struct {
		IATA string `json:"iata"`
	} `json:"aircraft"`
	Live *struct {
		Updated         string  `json:"updated"`
		Latitude        float64 `json:"latitude"`
		Longitude       float64 `json:"longitude"`
		Altitude        float64 `json:"altitude"`
		Direction       float64 `json:"direction"`
		SpeedHorizontal float64 `json:"speed_horizontal"`
		IsGround        bool    `json:"is_ground"`
	} `json:"live"`
}

type aviationFlightsResponse struct {
	Data []aviationFlight `json:"data"`
}

type aviationErrorResponse struct {
	Error struct {
		Code    string `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

// aviationGet calls one AviationStack endpoint and decodes its answer.
func (c *FlightClient) aviationGet(ctx context.Context, path string, q url.Values, params string, out any) error {
	if !c.Configured() {
		return c.missingKey()
	}
	q.Set("access_key", c.aviationKey)
	endpoint := c.aviationBase + path

	req, err := http.NewRequest(http.MethodGet, endpoint+"?"+q.Encode(), nil)
	if err != nil {
		return fmt.Errorf("AviationStack: build request: %w", err)
	}
	body, _, err := doRequest(ctx, c.http, req, c.rec, callSpec{
		api:      aviationAPIName,
		file:     flightFile,
		endpoint: endpoint,
		params:   params,
	})

	// AviationStack describes refusals (bad key, plan limits) in a JSON body.
	var apiErr aviationErrorResponse
	if json.Unmarshal(body, &apiErr) == nil && apiErr.Error.Code != "" {
		msg := fmt.Sprintf("AviationStack refused the request (%s): %s", apiErr.Error.Code, apiErr.Error.Message)
		if apiErr.Error.Code == "https_access_restricted" {
			msg += " Set AVIATIONSTACK_BASE_URL=http://api.aviationstack.com/v1 in backend/.env for this plan."
		}
		return errors.New(msg)
	}
	if err != nil {
		return err
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("AviationStack: unexpected response format: %w", err)
	}
	return nil
}

func (f aviationFlight) toInfo() FlightInfo {
	info := FlightInfo{
		FlightNumber: f.Flight.IATA,
		Callsign:     f.Flight.ICAO,
		Airline:      f.Airline.Name,
		Status:       f.FlightStatus,
		FlightDate:   f.FlightDate,
		Departure:    f.Departure.toEndpoint(),
		Arrival:      f.Arrival.toEndpoint(),
	}
	if f.Live != nil {
		info.Live = &LivePosition{
			Lat:       f.Live.Latitude,
			Lon:       f.Live.Longitude,
			AltitudeM: f.Live.Altitude,
			SpeedKmh:  f.Live.SpeedHorizontal,
			Heading:   f.Live.Direction,
			OnGround:  f.Live.IsGround,
			UpdatedAt: f.Live.Updated,
		}
	}
	return info
}

func (e aviationEndpoint) toEndpoint() FlightEndpoint {
	return FlightEndpoint{
		Airport:   e.Airport,
		IATA:      e.IATA,
		Terminal:  e.Terminal,
		Gate:      e.Gate,
		Scheduled: e.Scheduled,
		Estimated: e.Estimated,
		Actual:    e.Actual,
		DelayMin:  e.Delay,
	}
}

func (f aviationFlight) isCodeshare() bool {
	raw := strings.TrimSpace(string(f.Flight.Codeshared))
	return raw != "" && raw != "null"
}

// ---------------------------------------------------------------------------
// Live status
// ---------------------------------------------------------------------------

// StatusByFlightNumber returns the current status of a flight. It uses
// AviationStack when a key is set and falls back to OpenSky otherwise, or
// when AviationStack fails.
func (c *FlightClient) StatusByFlightNumber(ctx context.Context, flightNumber string) (*FlightStatusResult, error) {
	fn, err := NormalizeFlightNumber(flightNumber)
	if err != nil {
		return nil, err
	}

	// Why OpenSky is used, if it is: no key, or AviationStack failed.
	fallback := messages.New("flight.opensky_no_key",
		"Live position from OpenSky Network (AVIATIONSTACK_API_KEY is not set). OpenSky tracks aircraft in the air and has no schedule, gate or delay data.")
	if c.Configured() {
		q := url.Values{}
		q.Set("limit", "10")
		// Three letters followed by digits is an ICAO callsign, otherwise IATA.
		filter := "flight_iata"
		if icaoFlightPattern.MatchString(fn) {
			filter = "flight_icao"
		}
		q.Set(filter, fn)

		var payload aviationFlightsResponse
		err := c.aviationGet(ctx, "/flights", q, fmt.Sprintf("%s=%s limit=10", filter, fn), &payload)
		if err == nil {
			result := &FlightStatusResult{Provider: "aviationstack", Flights: make([]FlightInfo, 0, len(payload.Data)), Notices: []messages.Message{}}
			for _, f := range payload.Data {
				result.Flights = append(result.Flights, f.toInfo())
			}
			if len(result.Flights) == 0 {
				result.Notices = append(result.Notices, messages.New("flight.none_today",
					fmt.Sprintf("AviationStack has no flight %s scheduled today.", fn), "flight", fn))
			}
			return result, nil
		}
		fallback = messages.New("flight.opensky_after_error",
			fmt.Sprintf("Live position from OpenSky Network (%s). OpenSky tracks aircraft in the air and has no schedule, gate or delay data.", err.Error()),
			"error", err.Error())
	}

	result, errSky := c.openSkyStatus(ctx, fn)
	if errSky != nil {
		if c.Configured() {
			return nil, fmt.Errorf("%s; OpenSky fallback: %w", fallback.Params["error"], errSky)
		}
		return nil, errSky
	}
	result.Notices = append([]messages.Message{fallback}, result.Notices...)
	return result, nil
}

// StatusByAirport returns the departures or arrivals board of an airport.
// direction is "departure" or "arrival". This needs AviationStack.
func (c *FlightClient) StatusByAirport(ctx context.Context, airport, direction string) (*FlightStatusResult, error) {
	code, err := NormalizeAirport(airport)
	if err != nil {
		return nil, err
	}
	filter := "dep_iata"
	if direction == "arrival" {
		filter = "arr_iata"
	}

	q := url.Values{}
	q.Set(filter, code)
	q.Set("limit", "30")

	var payload aviationFlightsResponse
	if err := c.aviationGet(ctx, "/flights", q, fmt.Sprintf("%s=%s limit=30", filter, code), &payload); err != nil {
		return nil, err
	}

	result := &FlightStatusResult{Provider: "aviationstack", Flights: make([]FlightInfo, 0, len(payload.Data)), Notices: []messages.Message{}}
	for _, f := range payload.Data {
		if f.isCodeshare() {
			continue // the operating flight is already in the list
		}
		result.Flights = append(result.Flights, f.toInfo())
	}
	if len(result.Flights) == 0 {
		result.Notices = append(result.Notices, messages.New("flight.board_empty",
			fmt.Sprintf("AviationStack lists no %s flights for %s right now.", direction, code),
			"direction", direction, "airport", code))
	}
	return result, nil
}

// ---------------------------------------------------------------------------
// OpenSky fallback
// ---------------------------------------------------------------------------

type openSkyResponse struct {
	Time   int64   `json:"time"`
	States [][]any `json:"states"`
}

// callsignFor converts a flight number to the ICAO callsign OpenSky uses.
func callsignFor(fn string) (callsign, airline string, err error) {
	if m := icaoFlightPattern.FindStringSubmatch(fn); m != nil {
		for _, entry := range airlineICAO {
			if entry[0] == m[1] {
				airline = entry[1]
				break
			}
		}
		return fn, airline, nil
	}
	m := iataFlightPattern.FindStringSubmatch(fn)
	if m == nil {
		return "", "", fmt.Errorf("%q is not a flight number", fn)
	}
	entry, ok := airlineICAO[m[1]]
	if !ok {
		return "", "", messages.New("flight.airline_unknown", fmt.Sprintf("airline code %s is not in the built-in IATA-to-ICAO table: "+
			"enter the ICAO callsign instead (for example AFR1234), or set AVIATIONSTACK_API_KEY", m[1]), "airline", m[1])
	}
	return entry[0] + m[2], entry[1], nil
}

func (c *FlightClient) openSkyStatus(ctx context.Context, fn string) (*FlightStatusResult, error) {
	callsign, airline, err := callsignFor(fn)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequest(http.MethodGet, openSkyEndpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("OpenSky: build request: %w", err)
	}
	body, _, err := doRequest(ctx, c.http, req, c.rec, callSpec{
		api:      openSkyAPIName,
		file:     flightFile,
		endpoint: openSkyEndpoint,
		params:   fmt.Sprintf("all state vectors, matched on callsign=%s (from flight %s)", callsign, fn),
		maxBytes: 48 << 20,
	})
	if err != nil {
		return nil, err
	}

	var payload openSkyResponse
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("OpenSky: unexpected response format: %w", err)
	}

	result := &FlightStatusResult{Provider: "opensky", Flights: []FlightInfo{}, Notices: []messages.Message{}}
	for _, s := range payload.States {
		// State vector layout: 0 icao24, 1 callsign, 2 origin_country,
		// 4 last_contact, 5 longitude, 6 latitude, 7 baro_altitude,
		// 8 on_ground, 9 velocity (m/s), 10 true_track.
		if len(s) < 11 || strings.TrimSpace(asString(s[1])) != callsign {
			continue
		}
		onGround, _ := s[8].(bool)
		status := "en route"
		if onGround {
			status = "on the ground"
		}
		result.Flights = append(result.Flights, FlightInfo{
			FlightNumber: fn,
			Callsign:     callsign,
			Airline:      airline,
			Status:       status,
			FlightDate:   time.Unix(payload.Time, 0).UTC().Format(isoDate),
			Live: &LivePosition{
				Lat:           asFloat(s[6]),
				Lon:           asFloat(s[5]),
				AltitudeM:     asFloat(s[7]),
				SpeedKmh:      round1(asFloat(s[9]) * 3.6),
				Heading:       asFloat(s[10]),
				OnGround:      onGround,
				OriginCountry: asString(s[2]),
				UpdatedAt:     time.Unix(int64(asFloat(s[4])), 0).UTC().Format(time.RFC3339),
			},
		})
	}
	if len(result.Flights) == 0 {
		result.Notices = append(result.Notices, messages.New("flight.no_aircraft",
			fmt.Sprintf("No aircraft is currently broadcasting the callsign %s: the flight is not in the air right now, or it flies under another callsign.", callsign),
			"callsign", callsign))
	}
	return result, nil
}

func asString(v any) string {
	s, _ := v.(string)
	return s
}

func asFloat(v any) float64 {
	f, _ := v.(float64)
	return f
}

// ---------------------------------------------------------------------------
// Route search
// ---------------------------------------------------------------------------

// SearchFlights lists flights between two airports for a departure date and,
// when returnDate is not empty, flights back on the return date. Dates are
// "YYYY-MM-DD" and already validated by the caller. This needs AviationStack.
func (c *FlightClient) SearchFlights(ctx context.Context, origin, destination, departureDate, returnDate string, today time.Time) (*FlightSearchResult, error) {
	from, err := NormalizeAirport(origin)
	if err != nil {
		return nil, fmt.Errorf("origin: %w", err)
	}
	to, err := NormalizeAirport(destination)
	if err != nil {
		return nil, fmt.Errorf("destination: %w", err)
	}
	if from == to {
		return nil, messages.New("airport.same", "origin and destination must be different airports")
	}
	if !c.Configured() {
		return nil, c.missingKey()
	}

	result := &FlightSearchResult{Provider: "aviationstack", Outbound: []FlightOffer{}, Return: []FlightOffer{}, Notices: []messages.Message{}}

	outbound, notice, err := c.searchLeg(ctx, from, to, departureDate, today)
	if err != nil {
		return nil, err
	}
	result.Outbound = outbound
	result.Notices = appendNotice(result.Notices, notice)

	if returnDate != "" {
		back, notice, err := c.searchLeg(ctx, to, from, returnDate, today)
		if err != nil {
			failed := messages.New("flight.return_failed", "Return flights could not be loaded: "+err.Error(), "error", err.Error())
			result.Notices = appendNotice(result.Notices, &failed)
		} else {
			result.Return = back
			result.Notices = appendNotice(result.Notices, notice)
		}
	}
	return result, nil
}

// searchLeg finds flights for one direction on one date.
func (c *FlightClient) searchLeg(ctx context.Context, from, to, date string, today time.Time) ([]FlightOffer, *messages.Message, error) {
	day, err := time.ParseInLocation(isoDate, date, time.UTC)
	if err != nil {
		return nil, nil, fmt.Errorf("invalid date %q", date)
	}

	// AviationStack publishes future schedules only for dates more than
	// 7 days ahead, and only on paid plans.
	if day.After(today.AddDate(0, 0, 7)) {
		offers, err := c.futureSchedule(ctx, from, to, date)
		if err == nil {
			return offers, nil, nil
		}
		offers, errToday := c.todaysRoute(ctx, from, to, date)
		if errToday != nil {
			return nil, nil, errToday
		}
		notice := messages.New("flight.future_unavailable", fmt.Sprintf("%s to %s: the schedule for %s is not available on this AviationStack plan (%v). "+
			"Showing the flights operating this route today; airlines usually keep the same flight numbers.", from, to, date, err),
			"from", from, "to", to, "date", date, "error", err.Error())
		return offers, &notice, nil
	}

	offers, err := c.todaysRoute(ctx, from, to, date)
	if err != nil {
		return nil, nil, err
	}
	if day.Equal(today) {
		return offers, nil, nil
	}
	notice := messages.New("flight.showing_today", fmt.Sprintf("%s to %s: AviationStack publishes schedules for today and for dates more than 7 days ahead. "+
		"Showing the flights operating this route today as a reference for %s.", from, to, date),
		"from", from, "to", to, "date", date)
	return offers, &notice, nil
}

// todaysRoute lists the flights operating a route today.
func (c *FlightClient) todaysRoute(ctx context.Context, from, to, date string) ([]FlightOffer, error) {
	q := url.Values{}
	q.Set("dep_iata", from)
	q.Set("arr_iata", to)
	q.Set("limit", "50")

	var payload aviationFlightsResponse
	if err := c.aviationGet(ctx, "/flights", q, fmt.Sprintf("dep_iata=%s arr_iata=%s limit=50 (requested date %s)", from, to, date), &payload); err != nil {
		return nil, err
	}

	offers := make([]FlightOffer, 0, len(payload.Data))
	seen := map[string]bool{}
	for _, f := range payload.Data {
		if f.isCodeshare() || f.Flight.IATA == "" || seen[f.Flight.IATA] {
			continue
		}
		seen[f.Flight.IATA] = true
		aircraft := ""
		if f.Aircraft != nil {
			aircraft = f.Aircraft.IATA
		}
		offers = append(offers, FlightOffer{
			FlightNumber:  f.Flight.IATA,
			Airline:       f.Airline.Name,
			Origin:        from,
			Destination:   to,
			Date:          date,
			DepartureTime: clockOf(f.Departure.Scheduled),
			ArrivalTime:   clockOf(f.Arrival.Scheduled),
			Status:        f.FlightStatus,
			Aircraft:      aircraft,
		})
	}
	return offers, nil
}

type aviationFutureResponse struct {
	Data []struct {
		Departure struct {
			ScheduledTime string `json:"scheduledTime"`
		} `json:"departure"`
		Arrival struct {
			IATACode      string `json:"iataCode"`
			ScheduledTime string `json:"scheduledTime"`
		} `json:"arrival"`
		Aircraft struct {
			ModelText string `json:"modelText"`
		} `json:"aircraft"`
		Airline struct {
			Name string `json:"name"`
		} `json:"airline"`
		Flight struct {
			IATANumber string `json:"iataNumber"`
		} `json:"flight"`
		Codeshared json.RawMessage `json:"codeshared"`
	} `json:"data"`
}

// futureSchedule reads the planned departures of the origin airport on a
// future date and keeps the flights that go to the destination.
func (c *FlightClient) futureSchedule(ctx context.Context, from, to, date string) ([]FlightOffer, error) {
	q := url.Values{}
	q.Set("iataCode", from)
	q.Set("type", "departure")
	q.Set("date", date)

	var payload aviationFutureResponse
	if err := c.aviationGet(ctx, "/flightsFuture", q, fmt.Sprintf("iataCode=%s type=departure date=%s (filtered on arrival=%s)", from, date, to), &payload); err != nil {
		return nil, err
	}

	offers := []FlightOffer{}
	seen := map[string]bool{}
	for _, f := range payload.Data {
		number := strings.ToUpper(f.Flight.IATANumber)
		codeshare := strings.TrimSpace(string(f.Codeshared))
		if !strings.EqualFold(f.Arrival.IATACode, to) || number == "" || seen[number] || (codeshare != "" && codeshare != "null") {
			continue
		}
		seen[number] = true
		offers = append(offers, FlightOffer{
			FlightNumber:  number,
			Airline:       titleCase(f.Airline.Name),
			Origin:        from,
			Destination:   to,
			Date:          date,
			DepartureTime: f.Departure.ScheduledTime,
			ArrivalTime:   f.Arrival.ScheduledTime,
			Status:        "scheduled",
			Aircraft:      strings.ToUpper(f.Aircraft.ModelText),
		})
	}
	return offers, nil
}

// clockOf extracts "HH:MM" from an ISO timestamp such as
// "2026-11-29T06:25:00+00:00". AviationStack reports airport-local times.
func clockOf(timestamp string) string {
	if len(timestamp) >= 16 && timestamp[10] == 'T' {
		return timestamp[11:16]
	}
	return timestamp
}

// titleCase capitalises each word ("air france" -> "Air France"); the future
// schedule endpoint returns names in lower case.
func titleCase(s string) string {
	words := strings.Fields(s)
	for i, w := range words {
		words[i] = strings.ToUpper(w[:1]) + w[1:]
	}
	return strings.Join(words, " ")
}

func appendNotice(notices []messages.Message, notice *messages.Message) []messages.Message {
	if notice != nil {
		return append(notices, *notice)
	}
	return notices
}
