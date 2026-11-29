package handlers

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"travelagency/internal/clients"
	"travelagency/internal/services"
)

// HotelHandler serves the Hotels Database Manager (CRUD + enrichment).
type HotelHandler struct {
	hotels       *services.HotelService
	orchestrator *services.TripOrchestrator
}

// List handles GET /api/hotels?destination_id=&source_api=&q=.
func (h *HotelHandler) List(c *gin.Context) {
	destinationID, _ := strconv.ParseUint(c.Query("destination_id"), 10, 32)
	hotels, err := h.hotels.List(services.HotelFilter{
		DestinationID: uint(destinationID),
		SourceAPI:     c.Query("source_api"),
		Query:         c.Query("q"),
	})
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, hotels)
}

// Get handles GET /api/hotels/:id.
func (h *HotelHandler) Get(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	hotel, err := h.hotels.Get(id)
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, hotel)
}

// Create handles POST /api/hotels: a hotel entered by the agency.
func (h *HotelHandler) Create(c *gin.Context) {
	var input services.HotelInput
	if !bindJSON(c, &input) {
		return
	}
	hotel, err := h.hotels.Create(input)
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusCreated, hotel)
}

// Update handles PUT /api/hotels/:id: edit price, stars, details.
func (h *HotelHandler) Update(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var input services.HotelInput
	if !bindJSON(c, &input) {
		return
	}
	hotel, err := h.hotels.Update(id, input)
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, hotel)
}

// Delete handles DELETE /api/hotels/:id.
func (h *HotelHandler) Delete(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	if err := h.hotels.Delete(id); err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.Status(http.StatusNoContent)
}

// Enrich handles POST /api/hotels/:id/enrich?force=true: the scraper reads
// the hotel's website and completes the hotel row.
func (h *HotelHandler) Enrich(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	ctx := clients.WithTrigger(c.Request.Context(), "hotel_enrich")
	result, err := h.orchestrator.EnrichHotel(ctx, id, c.Query("force") == "true")
	if err != nil {
		writeError(c, err, http.StatusBadGateway)
		return
	}
	c.JSON(http.StatusOK, result)
}
