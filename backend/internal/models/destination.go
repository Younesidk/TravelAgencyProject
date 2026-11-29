// Package models defines the SQLite schema (GORM models).
package models

import "time"

// Destination is a geocoded city. It is created the first time a city is
// searched and reused afterwards, so the geocoding API is called once per city.
type Destination struct {
	ID uint `gorm:"primaryKey" json:"id"`
	// NameKey is the lower-cased city name; SearchKey is the lower-cased text
	// the user typed the first time. Both are used for cache lookups.
	NameKey      string     `gorm:"size:160;index" json:"-"`
	SearchKey    string     `gorm:"size:160;index" json:"-"`
	Name         string     `gorm:"size:160;not null;uniqueIndex:idx_destination_name_country,priority:1" json:"name"`
	Country      string     `gorm:"size:120;uniqueIndex:idx_destination_name_country,priority:2" json:"country"`
	Lat          float64    `json:"lat"`
	Lon          float64    `json:"lon"`
	Timezone     string     `gorm:"size:80" json:"timezone"`
	SourceAPI    string     `gorm:"size:40" json:"source_api"`
	LastSyncedAt *time.Time `json:"last_synced_at"`
	CreatedAt    time.Time  `json:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
}

// SyncRecord remembers when a given API result set (for example "hotels within
// 5000 m of destination 3") was last written to SQLite. The orchestrator reads
// it to decide between a cache hit and a new API call.
type SyncRecord struct {
	ID            uint      `gorm:"primaryKey" json:"id"`
	CacheKey      string    `gorm:"size:200;uniqueIndex;not null" json:"cache_key"`
	DestinationID uint      `gorm:"index" json:"destination_id"`
	ItemCount     int       `json:"item_count"`
	SyncedAt      time.Time `json:"synced_at"`
}
