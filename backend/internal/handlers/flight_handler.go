package handlers

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"travelagency/internal/clients"
	"travelagency/internal/messages"
	"travelagency/internal/validators"
)

// FlightHandler serves the Flights tab. Flights depend on no other API, so
// the handler calls the flight client directly.
type FlightHandler struct {
	flights *clients.FlightClient
}

// Status handles GET /api/flights/status.
//
//	?flight_number=AF1234            live status of one flight
//	?airport=CDG&direction=departure departures (or arrival) board of an airport
func (h *FlightHandler) Status(c *gin.Context) {
	ctx := clients.WithTrigger(c.Request.Context(), "flight_status")
	flightNumber := strings.TrimSpace(c.Query("flight_number"))
	airport := strings.TrimSpace(c.Query("airport"))

	switch {
	case flightNumber != "":
		if _, err := clients.NormalizeFlightNumber(flightNumber); err != nil {
			badRequest(c, "flight_number", messages.From(err))
			return
		}
		result, err := h.flights.StatusByFlightNumber(ctx, flightNumber)
		if err != nil {
			writeError(c, err, http.StatusBadGateway)
			return
		}
		c.JSON(http.StatusOK, result)

	case airport != "":
		if _, err := clients.NormalizeAirport(airport); err != nil {
			badRequest(c, "airport", messages.From(err))
			return
		}
		direction := c.DefaultQuery("direction", "departure")
		if direction != "departure" && direction != "arrival" {
			badRequest(c, "direction", messages.New("flight.direction_invalid", "direction must be departure or arrival"))
			return
		}
		result, err := h.flights.StatusByAirport(ctx, airport, direction)
		if err != nil {
			writeError(c, err, http.StatusBadGateway)
			return
		}
		c.JSON(http.StatusOK, result)

	default:
		badRequest(c, "flight_number", messages.New("flight.lookup_required", "give a flight number or an airport code"))
	}
}

// Search handles GET /api/flights/search?origin=&destination=&departure_date=&return_date=.
// The dates go through the same validator as booking dates.
func (h *FlightHandler) Search(c *gin.Context) {
	today := validators.Today()
	errs := validators.FieldErrors{}

	origin, err := clients.NormalizeAirport(c.Query("origin"))
	if err != nil {
		errs.Add("origin", messages.From(err))
	}
	destination, err := clients.NormalizeAirport(c.Query("destination"))
	if err != nil {
		errs.Add("destination", messages.From(err))
	}
	if origin != "" && origin == destination {
		errs.Add("destination", messages.New("airport.same", "origin and destination must be different airports"))
	}

	departureDate, returnDate := c.Query("departure_date"), c.Query("return_date")
	if departureDate == "" {
		errs.Add("flight_departure_date", messages.New("flight.departure_required", "departure date is required (YYYY-MM-DD)"))
	}
	_, _, dateErrs := validators.ValidateFlightDates(departureDate, returnDate, today)
	errs.Merge(dateErrs)

	if errs.HasErrors() {
		writeError(c, errs, http.StatusBadRequest)
		return
	}

	ctx := clients.WithTrigger(c.Request.Context(), "flight_search")
	result, err := h.flights.SearchFlights(ctx, origin, destination, departureDate, returnDate, today)
	if err != nil {
		// A missing key becomes 503 with the variable name; a refusal or a
		// failure of AviationStack becomes 502.
		writeError(c, err, http.StatusBadGateway)
		return
	}
	c.JSON(http.StatusOK, result)
}
