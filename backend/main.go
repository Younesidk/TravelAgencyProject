// Travel Agency backend: a Gin REST API that orchestrates specialised
// external APIs and stores what they return in SQLite.
//
//	go run .          start the server (http://localhost:8080)
//	go test ./...     run the unit tests
package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"

	"travelagency/internal/clients"
	"travelagency/internal/config"
	"travelagency/internal/database"
	"travelagency/internal/handlers"
	"travelagency/internal/services"
)

func main() {
	cfg := config.Load()

	db, err := database.Open(cfg.DBPath)
	if err != nil {
		log.Fatalf("database: %v", err)
	}

	// Every client reports its calls to the logger, which fills api_call_logs.
	apiLog := services.NewAPILogger(db)

	geoapify := clients.NewGeoapifyClient(cfg.GeoapifyKey, apiLog)
	overpass := clients.NewOverpassClient(cfg.OverpassURLs, apiLog)
	tavily := clients.NewTavilyClient(cfg.TavilyKey, apiLog)
	scraper := clients.NewScraperClient(apiLog)
	weather := clients.NewWeatherClient(apiLog)
	timeAPI := clients.NewTimeClient(apiLog)
	flights := clients.NewFlightClient(cfg.AviationStackKey, cfg.AviationStackURL, apiLog)

	orchestrator := services.NewTripOrchestrator(db, apiLog, cfg.CacheTTL,
		geoapify, overpass, tavily, scraper, weather, timeAPI)

	if os.Getenv("GIN_MODE") == "" {
		gin.SetMode(gin.ReleaseMode)
	}
	router := handlers.NewRouter(handlers.Dependencies{
		DB:           db,
		Config:       cfg,
		Orchestrator: orchestrator,
		Hotels:       services.NewHotelService(db),
		Bookings:     services.NewBookingService(db),
		Flights:      flights,
	})

	logStartup(cfg)

	server := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server: %v", err)
		}
	}()

	// Stop cleanly on Ctrl+C so SQLite can checkpoint its WAL file.
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop

	log.Println("shutting down...")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(ctx); err != nil {
		log.Printf("shutdown: %v", err)
	}
	if sqlDB, err := db.DB(); err == nil {
		sqlDB.Close()
	}
}

func logStartup(cfg config.Config) {
	keyState := func(key string) string {
		if key == "" {
			return "missing (feature degraded, see .env.example)"
		}
		return "configured"
	}
	log.Printf("Travel Agency API listening on http://localhost:%s", cfg.Port)
	log.Printf("  SQLite database       : %s (WAL)", cfg.DBPath)
	log.Printf("  GEOAPIFY_API_KEY      : %s", keyState(cfg.GeoapifyKey))
	log.Printf("  TAVILY_API_KEY        : %s", keyState(cfg.TavilyKey))
	log.Printf("  AVIATIONSTACK_API_KEY : %s", keyState(cfg.AviationStackKey))
	log.Printf("  No key needed         : Overpass, Open-Meteo, TimeAPI.io, OpenSky")
}
