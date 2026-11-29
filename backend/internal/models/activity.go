package models

import "time"

// Activity is a point of interest (Overpass / Nominatim) or a local event
// found in the news (Google News RSS). Like Hotel it has an internal ID plus the unique composite
// key (SourceAPI, ExternalID) used for upserts.
type Activity struct {
	ID            uint         `gorm:"primaryKey" json:"id"`
	ExternalID    string       `gorm:"size:120;not null;uniqueIndex:idx_activity_source_external,priority:2" json:"external_id"`
	SourceAPI     string       `gorm:"size:40;not null;uniqueIndex:idx_activity_source_external,priority:1" json:"source_api"`
	DestinationID uint         `gorm:"not null;index" json:"destination_id"`
	Destination   *Destination `gorm:"constraint:OnUpdate:CASCADE,OnDelete:RESTRICT" json:"destination,omitempty"`
	Name          string       `gorm:"size:300;not null" json:"name"`
	// Category is one of: attraction, museum, restaurant, park, event.
	Category     string  `gorm:"size:40;index" json:"category"`
	Address      string  `gorm:"size:300" json:"address"`
	Lat          float64 `json:"lat"`
	Lon          float64 `json:"lon"`
	Website      string  `gorm:"size:500" json:"website"`
	OpeningHours string  `gorm:"size:300" json:"opening_hours"`
	Description  string  `gorm:"size:1000" json:"description"`
	// EventDate is the travel month ("YYYY-MM") an event was found for.
	// It is empty for permanent points of interest.
	EventDate string    `gorm:"size:10;index" json:"event_date"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}
