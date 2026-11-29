package models

import "time"

// Watch groups: the four kinds of strategic watch asked for by the course.
// Watched pages carry one of them; news topics use the same keys.
const (
	WatchTechnology  = "technologie"
	WatchCompetition = "concurrence"
	WatchCommercial  = "commerciale"
	WatchSocietal    = "societale"
)

// Status of a watched page after its last check.
const (
	PageNew       = "new"       // first fingerprint recorded
	PageUnchanged = "unchanged" // same fingerprint as before
	PageChanged   = "changed"   // the visible text changed since the previous check
	PageError     = "error"     // the page could not be read
)

// WatchedPage is a public page followed by the strategic watch (an agency,
// a competitor, an official travel-advice page...). Its fingerprint is the
// SHA-256 of its visible text.
type WatchedPage struct {
	ID        uint       `gorm:"primaryKey" json:"id"`
	URL       string     `gorm:"size:400;uniqueIndex;not null" json:"url"`
	Name      string     `gorm:"size:160;not null" json:"name"`
	Kind      string     `gorm:"size:80" json:"kind"`
	Group     string     `gorm:"column:watch_group;size:40;index" json:"group"`
	Hash      string     `gorm:"size:64" json:"-"`
	Status    string     `gorm:"size:20" json:"status"`
	Error     string     `gorm:"size:300" json:"error"`
	CheckedAt *time.Time `json:"checked_at"`
	ChangedAt *time.Time `json:"changed_at"`
	CreatedAt time.Time  `json:"created_at"`
	UpdatedAt time.Time  `json:"updated_at"`
}

// PageChange records one detected change of a watched page.
type PageChange struct {
	ID            uint         `gorm:"primaryKey" json:"id"`
	WatchedPageID uint         `gorm:"not null;index" json:"watched_page_id"`
	WatchedPage   *WatchedPage `gorm:"constraint:OnUpdate:CASCADE,OnDelete:CASCADE" json:"page,omitempty"`
	DetectedAt    time.Time    `gorm:"index" json:"detected_at"`
}

// FeedItem is an article (Google News) or a public post (Mastodon) kept by
// the strategic watch. Feed is "media", "social" or a watch group.
// (Feed, URL) is unique: the same article is stored once per feed.
type FeedItem struct {
	ID          uint      `gorm:"primaryKey" json:"id"`
	Feed        string    `gorm:"size:30;not null;uniqueIndex:idx_feed_item,priority:1" json:"feed"`
	URL         string    `gorm:"size:700;not null;uniqueIndex:idx_feed_item,priority:2" json:"url"`
	Title       string    `gorm:"size:600" json:"title"`
	Source      string    `gorm:"size:160" json:"source"`
	PublishedAt time.Time `gorm:"index" json:"published_at"`
	FirstSeenAt time.Time `json:"first_seen_at"`
}

// FeedStatus is the result of the last collection of one feed.
type FeedStatus struct {
	Feed      string    `gorm:"primaryKey;size:30" json:"feed"`
	Status    string    `gorm:"size:20" json:"status"` // ok or error
	Error     string    `gorm:"size:300" json:"error"`
	CheckedAt time.Time `json:"checked_at"`
	// FirstCheckedAt is the first collection of the feed: items first seen
	// after it are "new"; everything found by the first collection is not.
	FirstCheckedAt time.Time `json:"-"`
}

// ExchangeRate is the EUR -> DZD rate of the Bank of Algeria. A single row
// (ID 1) holds the last good quotation and the result of the last attempt.
type ExchangeRate struct {
	ID            uint       `gorm:"primaryKey" json:"-"`
	Rate          float64    `json:"rate"`
	QuotationDate string     `gorm:"size:10" json:"date"`
	Source        string     `gorm:"size:200" json:"source"`
	Status        string     `gorm:"size:20" json:"status"` // ok or error
	Error         string     `gorm:"size:300" json:"error"`
	CheckedAt     time.Time  `json:"checked_at"`
	LastSuccessAt *time.Time `json:"last_success_at"`
}
