package models

import "time"

// ApiCallLog is one line of the API Inspector timeline. A row is written for
// every outgoing HTTP call to an external API, and for every call that was
// avoided because SQLite already had fresh data (CacheHit = true).
type ApiCallLog struct {
	ID       uint   `gorm:"primaryKey" json:"id"`
	APIName  string `gorm:"size:80;index" json:"api_name"`
	Endpoint string `gorm:"size:300" json:"endpoint"`
	// ClientFile is the Go file in internal/clients that made the call.
	ClientFile string `gorm:"size:80" json:"client_file"`
	// TriggerAction is the user action behind the call (trip_search,
	// hotel_enrich, route_calculation, flight_status, flight_search).
	TriggerAction string `gorm:"size:60;index" json:"trigger_action"`
	// Params are the inputs sent to the API, with API keys left out.
	Params       string    `gorm:"size:500" json:"params"`
	CacheHit     bool      `json:"cache_hit"`
	StatusCode   int       `json:"status_code"`
	DurationMs   int64     `json:"duration_ms"`
	ErrorMessage string    `gorm:"size:500" json:"error_message"`
	CreatedAt    time.Time `gorm:"index" json:"created_at"`
}
