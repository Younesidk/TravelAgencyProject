package handlers

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"travelagency/internal/clients"
	"travelagency/internal/messages"
)

// FlightHandler serves the Flights tab. Flights depend on no other API, so
// the handler calls the flight client (OpenSky Network, no key) directly.
type FlightHandler struct {
	flights *clients.FlightClient
}

// Status handles GET /api/flights/status?flight_number=AF1234: where the
// aircraft flying this flight number is right now.
func (h *FlightHandler) Status(c *gin.Context) {
	flightNumber := strings.TrimSpace(c.Query("flight_number"))
	if flightNumber == "" {
		badRequest(c, "flight_number", messages.New("flight.lookup_required", "give a flight number"))
		return
	}
	if _, err := clients.NormalizeFlightNumber(flightNumber); err != nil {
		badRequest(c, "flight_number", messages.From(err))
		return
	}
	ctx := clients.WithTrigger(c.Request.Context(), "flight_status")
	result, err := h.flights.StatusByFlightNumber(ctx, flightNumber)
	if err != nil {
		writeError(c, err, http.StatusBadGateway)
		return
	}
	c.JSON(http.StatusOK, result)
}
