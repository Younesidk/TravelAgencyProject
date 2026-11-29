package clients

// Flight client: OpenSky Network (no key, no account).
//
//	StatusByFlightNumber  "AF1234" -> live position of the aircraft
//	    OpenSky GET /api/states/all, matched on the ICAO callsign
//	    (OpenSky tracks aircraft in the air: no schedule, gate or delay data)
//
// A flight number is converted to the ICAO callsign OpenSky uses with a
// built-in airline table (AF1234 -> AFR1234).

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"travelagency/internal/messages"
)

const (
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
	Provider string             `json:"provider"` // always "opensky"
	Notices  []messages.Message `json:"notices"`
	Flights  []FlightInfo       `json:"flights"`
}

// FlightClient talks to OpenSky Network.
type FlightClient struct {
	http *http.Client
	rec  Recorder
}

// NewFlightClient builds the client.
func NewFlightClient(rec Recorder) *FlightClient {
	return &FlightClient{http: &http.Client{Timeout: 25 * time.Second}, rec: rec}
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

// StatusByFlightNumber returns where the aircraft flying this flight number
// is right now.
func (c *FlightClient) StatusByFlightNumber(ctx context.Context, flightNumber string) (*FlightStatusResult, error) {
	fn, err := NormalizeFlightNumber(flightNumber)
	if err != nil {
		return nil, err
	}
	return c.openSkyStatus(ctx, fn)
}

// ---------------------------------------------------------------------------
// OpenSky Network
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
			"enter the ICAO callsign instead (for example AFR1234)", m[1]), "airline", m[1])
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
