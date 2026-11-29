package handlers

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"travelagency/internal/clients"
	"travelagency/internal/config"
	"travelagency/internal/services"
)

// Dependencies groups what the router needs to build the handlers.
type Dependencies struct {
	DB           *gorm.DB
	Config       config.Config
	Orchestrator *services.TripOrchestrator
	Hotels       *services.HotelService
	Bookings     *services.BookingService
	Flights      *clients.FlightClient
	Veille       *services.VeilleService
}

// NewRouter declares every route of the REST API.
func NewRouter(deps Dependencies) *gin.Engine {
	router := gin.New()
	// The Docker health check calls /api/health every few seconds: keep it out of the log.
	requestLog := gin.LoggerWithConfig(gin.LoggerConfig{SkipPaths: []string{"/api/health"}})
	router.Use(requestLog, gin.Recovery(), cors(deps.Config.FrontendOrigin))

	trips := &TripHandler{db: deps.DB, orchestrator: deps.Orchestrator}
	hotels := &HotelHandler{hotels: deps.Hotels, orchestrator: deps.Orchestrator}
	bookings := &BookingHandler{bookings: deps.Bookings}
	flights := &FlightHandler{flights: deps.Flights}
	logs := &LogHandler{db: deps.DB, cfg: deps.Config}
	veille := &VeilleHandler{veille: deps.Veille}

	api := router.Group("/api")
	{
		api.GET("/health", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"status": "ok"}) })

		// Trip Explorer
		api.GET("/trips/search", trips.Search)
		api.POST("/routes", trips.Routes)
		api.GET("/destinations", trips.Destinations)
		api.GET("/activities", trips.Activities)

		// Hotels Database Manager
		api.GET("/hotels", hotels.List)
		api.POST("/hotels", hotels.Create)
		api.GET("/hotels/:id", hotels.Get)
		api.PUT("/hotels/:id", hotels.Update)
		api.DELETE("/hotels/:id", hotels.Delete)
		api.POST("/hotels/:id/enrich", hotels.Enrich)

		// My Bookings
		api.GET("/bookings", bookings.List)
		api.POST("/bookings", bookings.Create)
		api.GET("/bookings/:id", bookings.Get)
		api.PUT("/bookings/:id", bookings.Update)
		api.DELETE("/bookings/:id", bookings.Delete)
		api.POST("/bookings/:id/cancel", bookings.Cancel)
		api.POST("/bookings/:id/activities", bookings.AddActivity)
		api.DELETE("/bookings/:id/activities/:activityId", bookings.RemoveActivity)

		// Flights
		api.GET("/flights/status", flights.Status)

		// Strategic watch (Veille tab) and the EUR/DZD rate
		api.GET("/veille", veille.Report)
		api.POST("/veille/refresh", veille.Refresh)
		api.GET("/veille/export.csv", veille.Export)
		api.GET("/rates/eur-dzd", veille.Rate)

		// API Inspector
		api.GET("/logs", logs.List)
		api.DELETE("/logs", logs.Clear)
		api.GET("/meta/apis", logs.Catalog)
	}
	return router
}

// cors lets the Vite dev server (another origin) call the API.
func cors(allowedOrigin string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if origin := c.GetHeader("Origin"); origin != "" && origin == allowedOrigin {
			c.Header("Access-Control-Allow-Origin", origin)
			c.Header("Vary", "Origin")
			c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
			c.Header("Access-Control-Allow-Headers", "Content-Type")
		}
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}
