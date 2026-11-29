package models

import "time"

// Source identifiers stored in the source_api column of hotels and activities.
const (
	SourceOverpass = "overpass"
	SourceGeoapify = "geoapify" // rows saved before Geoapify was removed
	// SourceNominatim marks a place found by Nominatim (OpenStreetMap search).
	SourceNominatim = "nominatim"
	SourceTavily    = "tavily" // rows saved before Tavily was removed
	SourceManual    = "manual"
	// SourceGoogleNews marks an event found in the news (Google News RSS).
	SourceGoogleNews = "google_news"
)

// Hotel is referenced two ways:
//   - ID: the internal primary key, used by bookings (hotel_id FK);
//   - (SourceAPI, ExternalID): a unique composite key. Re-fetching the same
//     hotel from Overpass or Nominatim hits this key and updates the existing
//     row instead of inserting a duplicate.
type Hotel struct {
	ID            uint         `gorm:"primaryKey" json:"id"`
	ExternalID    string       `gorm:"size:120;not null;uniqueIndex:idx_hotel_source_external,priority:2" json:"external_id"`
	SourceAPI     string       `gorm:"size:40;not null;uniqueIndex:idx_hotel_source_external,priority:1" json:"source_api"`
	DestinationID uint         `gorm:"not null;index" json:"destination_id"`
	Destination   *Destination `gorm:"constraint:OnUpdate:CASCADE,OnDelete:RESTRICT" json:"destination,omitempty"`
	Name          string       `gorm:"size:200;not null" json:"name"`
	Address       string       `gorm:"size:300" json:"address"`
	Lat           float64      `json:"lat"`
	Lon           float64      `json:"lon"`
	Stars         int          `json:"stars"`
	PricePerNight float64      `json:"price_per_night"`
	Website       string       `gorm:"size:400" json:"website"`
	Phone         string       `gorm:"size:60" json:"phone"`
	Email         string       `gorm:"size:160" json:"email"`
	Description   string       `gorm:"size:1000" json:"description"`
	ImageURL      string       `gorm:"size:500" json:"image_url"`
	EnrichedAt    *time.Time   `json:"enriched_at"`
	CreatedAt     time.Time    `json:"created_at"`
	UpdatedAt     time.Time    `json:"updated_at"`
}
