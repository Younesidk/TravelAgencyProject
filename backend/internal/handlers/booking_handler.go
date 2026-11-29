package handlers

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"travelagency/internal/services"
	"travelagency/internal/validators"
)

// BookingHandler serves My Bookings (CRUD on bookings and their activities).
type BookingHandler struct {
	bookings *services.BookingService
}

// List handles GET /api/bookings.
func (h *BookingHandler) List(c *gin.Context) {
	bookings, err := h.bookings.List()
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, bookings)
}

// Get handles GET /api/bookings/:id.
func (h *BookingHandler) Get(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	booking, err := h.bookings.Get(id)
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, booking)
}

// Create handles POST /api/bookings. Invalid dates answer 400 with one
// message per field.
func (h *BookingHandler) Create(c *gin.Context) {
	var input services.BookingInput
	if !bindJSON(c, &input) {
		return
	}
	booking, err := h.bookings.Create(input, validators.Today())
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusCreated, booking)
}

// Update handles PUT /api/bookings/:id. The whole booking is validated
// again, including the activities already scheduled.
func (h *BookingHandler) Update(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var input services.BookingUpdateInput
	if !bindJSON(c, &input) {
		return
	}
	booking, err := h.bookings.Update(id, input, validators.Today())
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, booking)
}

// Cancel handles POST /api/bookings/:id/cancel.
func (h *BookingHandler) Cancel(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	booking, err := h.bookings.Cancel(id)
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, booking)
}

// Delete handles DELETE /api/bookings/:id.
func (h *BookingHandler) Delete(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	if err := h.bookings.Delete(id); err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.Status(http.StatusNoContent)
}

// AddActivity handles POST /api/bookings/:id/activities.
func (h *BookingHandler) AddActivity(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var input services.BookingActivityInput
	if !bindJSON(c, &input) {
		return
	}
	booking, err := h.bookings.AddActivity(id, input)
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusCreated, booking)
}

// RemoveActivity handles DELETE /api/bookings/:id/activities/:activityId.
func (h *BookingHandler) RemoveActivity(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	bookingActivityID, ok := pathID(c, "activityId")
	if !ok {
		return
	}
	booking, err := h.bookings.RemoveActivity(id, bookingActivityID)
	if err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, booking)
}
