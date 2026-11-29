package handlers

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"travelagency/internal/clients"
	"travelagency/internal/messages"
	"travelagency/internal/models"
	"travelagency/internal/services"
	"travelagency/internal/validators"
)

// TripHandler serves the Trip Explorer: search, routes, and reference lists.
type TripHandler struct {
	db           *gorm.DB
	orchestrator *services.TripOrchestrator
}

// Search handles GET /api/trips/search.
//
// Query parameters:
//
//	destination      city name (required)
//	check_in_date    YYYY-MM-DD (required)
//	check_out_date   YYYY-MM-DD (required)
//	radius           metres, 500 to 30000 (default 5000)
//	category         attraction | museum | restaurant | park (default attraction)
//	min_stars        0 to 5 (default 0 = any)
//	refresh          "true" bypasses the SQLite cache
func (h *TripHandler) Search(c *gin.Context) {
	errs := validators.FieldErrors{}
	today := validators.Today()

	destination := strings.TrimSpace(c.Query("destination"))
	switch {
	case destination == "":
		errs.Add("destination", messages.New("destination.required", "destination is required"))
	case len(destination) > 100:
		errs.Add("destination", messages.New("destination.too_long", "destination is limited to 100 characters", "max", "100"))
	}

	checkIn, checkOut, stayErrs := validators.ValidateStay(c.Query("check_in_date"), c.Query("check_out_date"), today)
	errs.Merge(stayErrs)

	radius := services.DefaultRadiusM
	if raw := c.Query("radius"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < services.MinRadiusM || value > services.MaxRadiusM {
			errs.Add("radius", messages.New("radius.range",
				fmt.Sprintf("radius must be a number of metres between %d and %d", services.MinRadiusM, services.MaxRadiusM),
				"min", strconv.Itoa(services.MinRadiusM), "max", strconv.Itoa(services.MaxRadiusM)))
		} else {
			radius = value
		}
	}

	category := c.DefaultQuery("category", "attraction")
	if !contains(clients.ActivityCategories, category) {
		errs.Add("category", messages.New("category.invalid", "category must be one of: "+strings.Join(clients.ActivityCategories, ", "),
			"allowed", strings.Join(clients.ActivityCategories, ", ")))
	}

	minStars := 0
	if raw := c.Query("min_stars"); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 0 || value > 5 {
			errs.Add("min_stars", messages.New("min_stars.range", "min_stars must be between 0 and 5"))
		} else {
			minStars = value
		}
	}

	if errs.HasErrors() {
		writeError(c, errs, http.StatusBadRequest)
		return
	}

	ctx := clients.WithTrigger(c.Request.Context(), "trip_search")
	result, err := h.orchestrator.SearchTrip(ctx, services.SearchParams{
		Destination:  destination,
		CheckIn:      checkIn,
		CheckOut:     checkOut,
		Today:        today,
		RadiusM:      radius,
		Category:     category,
		MinStars:     minStars,
		ForceRefresh: c.Query("refresh") == "true",
	})
	if err != nil {
		writeError(c, err, http.StatusBadGateway)
		return
	}
	c.JSON(http.StatusOK, result)
}

type routeRequest struct {
	HotelID     uint   `json:"hotel_id"`
	ActivityIDs []uint `json:"activity_ids"`
	Mode        string `json:"mode"`
}

// Routes handles POST /api/routes: distance and duration from a hotel to
// each selected activity, for one travel mode.
func (h *TripHandler) Routes(c *gin.Context) {
	var req routeRequest
	if !bindJSON(c, &req) {
		return
	}

	errs := validators.FieldErrors{}
	if req.HotelID == 0 {
		errs.Add("hotel_id", messages.New("routes.hotel_required", "choose a hotel"))
	}
	if len(req.ActivityIDs) == 0 {
		errs.Add("activity_ids", messages.New("routes.activity_required", "choose at least one activity"))
	} else if len(req.ActivityIDs) > 10 {
		errs.Add("activity_ids", messages.New("routes.too_many", "at most 10 activities per calculation", "max", "10"))
	}
	if req.Mode == "" {
		req.Mode = "drive"
	}
	if !contains(clients.RouteModes, req.Mode) {
		errs.Add("mode", messages.New("routes.mode_invalid", "mode must be one of: "+strings.Join(clients.RouteModes, ", "),
			"allowed", strings.Join(clients.RouteModes, ", ")))
	}
	if errs.HasErrors() {
		writeError(c, errs, http.StatusBadRequest)
		return
	}

	ctx := clients.WithTrigger(c.Request.Context(), "route_calculation")
	result, err := h.orchestrator.CalculateRoutes(ctx, req.HotelID, req.ActivityIDs, req.Mode)
	if err != nil {
		writeError(c, err, http.StatusBadGateway)
		return
	}
	c.JSON(http.StatusOK, result)
}

// Destinations handles GET /api/destinations: the cities stored in SQLite.
func (h *TripHandler) Destinations(c *gin.Context) {
	var destinations []models.Destination
	if err := h.db.Order("name").Find(&destinations).Error; err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, destinations)
}

// Activities handles GET /api/activities?destination_id=: the activities
// stored in SQLite for one destination. My Bookings uses it to schedule an
// activity without running a new search.
func (h *TripHandler) Activities(c *gin.Context) {
	destinationID, err := strconv.ParseUint(c.Query("destination_id"), 10, 32)
	if err != nil || destinationID == 0 {
		badRequest(c, "destination_id", messages.New("destination.id_required", "destination_id is required"))
		return
	}
	var activities []models.Activity
	if err := h.db.Where("destination_id = ?", destinationID).Order("category, name").Limit(500).Find(&activities).Error; err != nil {
		writeError(c, err, http.StatusInternalServerError)
		return
	}
	c.JSON(http.StatusOK, activities)
}

func contains(list []string, value string) bool {
	for _, item := range list {
		if item == value {
			return true
		}
	}
	return false
}
