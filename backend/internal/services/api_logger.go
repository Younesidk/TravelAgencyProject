// Package services holds the business logic: the orchestration of the API
// clients, the cache-aside rules, and the hotel and booking operations.
package services

import (
	"context"
	"log"
	"time"

	"gorm.io/gorm"

	"travelagency/internal/clients"
	"travelagency/internal/models"
)

// APILogger writes the api_call_logs table read by the API Inspector.
// It implements clients.Recorder, so every client reports to it.
type APILogger struct {
	db *gorm.DB
}

// NewAPILogger builds the logger.
func NewAPILogger(db *gorm.DB) *APILogger {
	return &APILogger{db: db}
}

// RecordCall stores one real outgoing API call (cache_hit = false).
func (l *APILogger) RecordCall(ctx context.Context, rec clients.CallRecord) {
	entry := models.ApiCallLog{
		APIName:       rec.APIName,
		ClientFile:    rec.ClientFile,
		Endpoint:      rec.Endpoint,
		TriggerAction: clients.TriggerFrom(ctx),
		Params:        truncate(rec.Params, 500),
		CacheHit:      false,
		StatusCode:    rec.StatusCode,
		DurationMs:    rec.Duration.Milliseconds(),
		CreatedAt:     time.Now(),
	}
	if rec.Err != nil {
		entry.ErrorMessage = truncate(rec.Err.Error(), 500)
	}
	l.save(&entry)
}

// RecordCacheHit stores a call that did NOT happen because SQLite already
// had fresh data (cache_hit = true). apiName is the API that was spared.
func (l *APILogger) RecordCacheHit(ctx context.Context, apiName, clientFile, table, params string) {
	l.save(&models.ApiCallLog{
		APIName:       apiName,
		ClientFile:    clientFile,
		Endpoint:      "SQLite table: " + table,
		TriggerAction: clients.TriggerFrom(ctx),
		Params:        truncate(params, 500),
		CacheHit:      true,
		CreatedAt:     time.Now(),
	})
}

func (l *APILogger) save(entry *models.ApiCallLog) {
	// A logging failure must never break the user's request. The request
	// context is deliberately not used: the log is written even if the
	// client has already disconnected.
	if err := l.db.Create(entry).Error; err != nil {
		log.Printf("api log: could not store entry for %s: %v", entry.APIName, err)
	}
}

func truncate(s string, max int) string {
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max])
}
