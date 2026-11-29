package services

// VeilleService runs the strategic watch ("veille stratégique") of the agency.
// It uses only public sources that need no account or key:
//
//	pagewatch_client.go  watched pages     -> SHA-256 of their text -> watched_pages, page_changes
//	news_client.go       Google News RSS   -> filtered articles     -> feed_items (media + 3 topics)
//	mastodon_client.go   public hashtags   -> filtered posts        -> feed_items (social)
//	exchange_client.go   Bank of Algeria   -> EUR/DZD rate          -> exchange_rates
//
// A run is started every hour by the scheduler (StartSchedule, see main.go)
// and on demand from the Veille tab. The Veille tab reads the result from
// SQLite only (Report), so opening it never calls an outside service.
//
// The four watches of the course map to the data like this:
//
//	technologie  APS page + Google News "numérique, paiement, réservation"
//	concurrence  TourRadar, Nomade Aventure, Terres d'Aventure pages
//	commerciale  Algerian agency pages + Google News "vol, hôtel, tarif"
//	societale    French travel-advice pages + Google News "visa, sécurité"

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"travelagency/internal/clients"
	"travelagency/internal/models"
)

// utf8BOM starts the CSV file so that Excel reads it as UTF-8.
var utf8BOM = string([]byte{0xEF, 0xBB, 0xBF})

// ErrWatchRunning is returned when a run is asked for while one is in progress.
var ErrWatchRunning = errors.New("a strategic watch run is already in progress")

const (
	newsShown   = 8 // articles shown per general feed
	topicShown  = 6 // articles shown per watch topic
	changesKept = 30
)

// VeilleService coordinates the watch clients and stores their results.
type VeilleService struct {
	db       *gorm.DB
	pages    *clients.PageWatchClient
	news     *clients.NewsClient
	mastodon *clients.MastodonClient
	exchange *clients.ExchangeClient

	running sync.Mutex
	busy    bool
	busyMu  sync.Mutex
}

// NewVeilleService builds the service and records the watched pages.
func NewVeilleService(db *gorm.DB, pages *clients.PageWatchClient, news *clients.NewsClient,
	mastodon *clients.MastodonClient, exchange *clients.ExchangeClient) (*VeilleService, error) {
	s := &VeilleService{db: db, pages: pages, news: news, mastodon: mastodon, exchange: exchange}
	return s, s.seedSources()
}

// seedSources inserts the watched pages, or updates their name and group.
func (s *VeilleService) seedSources() error {
	rows := make([]models.WatchedPage, 0, len(WatchSources))
	for _, src := range WatchSources {
		rows = append(rows, models.WatchedPage{URL: src.URL, Name: src.Name, Kind: src.Kind, Group: src.Group})
	}
	return s.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "url"}},
		DoUpdates: clause.AssignmentColumns([]string{"name", "kind", "watch_group", "updated_at"}),
	}).Create(&rows).Error
}

// RunSummary tells what one run found.
type RunSummary struct {
	StartedAt    time.Time `json:"started_at"`
	DurationMs   int64     `json:"duration_ms"`
	PagesChecked int       `json:"pages_checked"`
	PagesChanged int       `json:"pages_changed"`
	PagesFailed  int       `json:"pages_failed"`
	FeedsFailed  int       `json:"feeds_failed"`
	RateUpdated  bool      `json:"rate_updated"`
}

// Running reports whether a run is in progress.
func (s *VeilleService) Running() bool {
	s.busyMu.Lock()
	defer s.busyMu.Unlock()
	return s.busy
}

// Run checks the pages, collects the feeds and reads the exchange rate, in
// parallel. Only one run happens at a time.
func (s *VeilleService) Run(ctx context.Context) (RunSummary, error) {
	if !s.running.TryLock() {
		return RunSummary{}, ErrWatchRunning
	}
	defer s.running.Unlock()
	s.setBusy(true)
	defer s.setBusy(false)

	summary := RunSummary{StartedAt: time.Now()}
	var wg sync.WaitGroup
	wg.Add(3)
	go func() { defer wg.Done(); s.checkPages(ctx, &summary) }()
	go func() { defer wg.Done(); summary.FeedsFailed = s.collectFeeds(ctx) }()
	go func() { defer wg.Done(); summary.RateUpdated = s.refreshRate(ctx) }()
	wg.Wait()
	summary.DurationMs = time.Since(summary.StartedAt).Milliseconds()
	return summary, nil
}

func (s *VeilleService) setBusy(busy bool) {
	s.busyMu.Lock()
	s.busy = busy
	s.busyMu.Unlock()
}

// StartSchedule runs the watch shortly after start-up, then every interval,
// until ctx ends. An interval of 0 disables it.
func (s *VeilleService) StartSchedule(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		return
	}
	go func() {
		timer := time.NewTimer(15 * time.Second)
		defer timer.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
				runCtx, cancel := context.WithTimeout(clients.WithTrigger(ctx, "veille_schedule"), 2*time.Minute)
				summary, err := s.Run(runCtx)
				cancel()
				if err != nil {
					log.Printf("strategic watch: %v", err)
				} else {
					log.Printf("strategic watch: %d pages (%d changed, %d unreachable), %d feed(s) failed, rate updated: %v, %d ms",
						summary.PagesChecked, summary.PagesChanged, summary.PagesFailed, summary.FeedsFailed, summary.RateUpdated, summary.DurationMs)
				}
				timer.Reset(interval)
			}
		}
	}()
}

// -----------------------------------------------------------------------------
// Watched pages
// -----------------------------------------------------------------------------

func (s *VeilleService) checkPages(ctx context.Context, summary *RunSummary) {
	var pages []models.WatchedPage
	if err := s.db.Find(&pages).Error; err != nil {
		log.Printf("strategic watch: read watched pages: %v", err)
		return
	}

	var mu sync.Mutex
	var wg sync.WaitGroup
	slots := make(chan struct{}, 4) // at most 4 pages downloaded at once
	for i := range pages {
		wg.Add(1)
		go func(page *models.WatchedPage) {
			defer wg.Done()
			slots <- struct{}{}
			defer func() { <-slots }()
			hash, err := s.pages.Fingerprint(ctx, page.URL)
			status := s.recordPage(page, hash, err)
			mu.Lock()
			summary.PagesChecked++
			switch status {
			case models.PageChanged:
				summary.PagesChanged++
			case models.PageError:
				summary.PagesFailed++
			}
			mu.Unlock()
		}(&pages[i])
	}
	wg.Wait()

	// Keep only the most recent changes.
	s.db.Exec(`DELETE FROM page_changes WHERE id NOT IN (SELECT id FROM page_changes ORDER BY detected_at DESC LIMIT ?)`, changesKept)
}

// recordPage stores the result of one check and returns the page's status.
// A failed check keeps the previous fingerprint, so the next good check is
// still compared with the last known content.
func (s *VeilleService) recordPage(page *models.WatchedPage, hash string, fetchErr error) string {
	now := time.Now()
	updates := map[string]any{"checked_at": now}
	status := models.PageError
	switch {
	case fetchErr != nil:
		updates["error"] = pageFailure(fetchErr)
	case page.Hash == "":
		status = models.PageNew
	case page.Hash == hash:
		status = models.PageUnchanged
	default:
		status = models.PageChanged
		updates["changed_at"] = now
	}
	updates["status"] = status
	if fetchErr == nil {
		updates["hash"] = hash
		updates["error"] = ""
	}
	if err := s.db.Model(&models.WatchedPage{}).Where("id = ?", page.ID).Updates(updates).Error; err != nil {
		log.Printf("strategic watch: save %s: %v", page.Name, err)
	}
	if status == models.PageChanged {
		s.db.Create(&models.PageChange{WatchedPageID: page.ID, DetectedAt: now})
	}
	return status
}

// pageFailure turns an error into a short reason for the Veille tab.
func pageFailure(err error) string {
	var status *clients.HTTPStatusError
	switch {
	case errors.As(err, &status):
		return fmt.Sprintf("HTTP %d", status.Status)
	case errors.Is(err, clients.ErrPageTooShort):
		return "content_too_short"
	case strings.Contains(err.Error(), "timed out"):
		return "timeout"
	default:
		return "unreachable"
	}
}

// -----------------------------------------------------------------------------
// News and social feeds
// -----------------------------------------------------------------------------

// collectFeeds reads every feed and returns how many failed. A failed feed
// keeps the items it had: the Veille tab shows them with a warning.
func (s *VeilleService) collectFeeds(ctx context.Context) int {
	now := time.Now()
	var mu sync.Mutex
	failed := 0
	var wg sync.WaitGroup

	for feed, query := range newsQueries {
		wg.Add(1)
		go func(feed, query string) {
			defer wg.Done()
			items, err := s.news.Search(ctx, query)
			var rows []models.FeedItem
			for _, item := range SelectNews(items, feed, now) {
				rows = append(rows, models.FeedItem{Feed: feed, URL: item.URL, Title: item.Title, Source: item.Source, PublishedAt: item.Date})
			}
			if !s.saveFeed(feed, rows, err) {
				mu.Lock()
				failed++
				mu.Unlock()
			}
		}(feed, query)
	}

	wg.Add(1)
	go func() {
		defer wg.Done()
		var posts []clients.SocialPost
		var lastErr error
		answered := 0
		for _, tag := range socialTags {
			found, err := s.mastodon.TagTimeline(ctx, tag)
			if err != nil {
				lastErr = err
				continue
			}
			answered++
			posts = append(posts, found...)
		}
		if answered > 0 {
			lastErr = nil
		}
		var rows []models.FeedItem
		for _, post := range SelectSocial(posts, now) {
			rows = append(rows, models.FeedItem{Feed: FeedSocial, URL: post.URL, Title: post.Text, Source: post.Author, PublishedAt: post.Date})
		}
		if !s.saveFeed(FeedSocial, rows, lastErr) {
			mu.Lock()
			failed++
			mu.Unlock()
		}
	}()

	wg.Wait()
	return failed
}

// saveFeed stores new items and the feed's status. It returns false when the
// feed could not be read.
func (s *VeilleService) saveFeed(feed string, rows []models.FeedItem, fetchErr error) bool {
	now := time.Now()
	var previous models.FeedStatus
	firstChecked := now
	if s.db.First(&previous, "feed = ?", feed).Error == nil && !previous.FirstCheckedAt.IsZero() {
		firstChecked = previous.FirstCheckedAt
	}

	state := models.FeedStatus{Feed: feed, Status: "ok", CheckedAt: now, FirstCheckedAt: firstChecked}
	if fetchErr != nil {
		state.Status, state.Error = "error", truncate(fetchErr.Error(), 300)
	} else if len(rows) > 0 {
		for i := range rows {
			rows[i].FirstSeenAt = now
			rows[i].Title = truncate(rows[i].Title, 600)
		}
		// An article already stored keeps its first_seen_at: it is not new again.
		if err := s.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&rows).Error; err != nil {
			state.Status, state.Error = "error", truncate(err.Error(), 300)
		}
	}
	s.db.Save(&state)
	return state.Status == "ok"
}

// -----------------------------------------------------------------------------
// Exchange rate
// -----------------------------------------------------------------------------

// refreshRate reads the Bank of Algeria rate. The last good rate is kept when
// the page cannot be read, is older than the stored one, or moved by more
// than 20 % (more likely a misreading than a real change).
func (s *VeilleService) refreshRate(ctx context.Context) bool {
	now := time.Now()
	var row models.ExchangeRate
	s.db.FirstOrInit(&row, models.ExchangeRate{ID: 1})
	row.CheckedAt, row.Source = now, clients.ExchangeSource

	quote, err := s.exchange.EURRate(ctx)
	switch {
	case err != nil:
	case row.Rate > 0 && quote.Date < row.QuotationDate:
		err = errors.New("quotation older than the stored rate")
	case row.Rate > 0 && math.Abs(quote.Rate/row.Rate-1) > 0.2:
		err = fmt.Errorf("rate moved by more than 20 %% (%.4f -> %.4f), kept the previous one", row.Rate, quote.Rate)
	}
	if err != nil {
		row.Status, row.Error = "error", truncate(err.Error(), 300)
	} else {
		row.Rate, row.QuotationDate = quote.Rate, quote.Date
		row.Status, row.Error, row.LastSuccessAt = "ok", "", &now
	}
	if saveErr := s.db.Save(&row).Error; saveErr != nil {
		log.Printf("strategic watch: save exchange rate: %v", saveErr)
	}
	return err == nil
}

// Rate returns the stored EUR/DZD rate, or nil when none was ever read.
func (s *VeilleService) Rate() *models.ExchangeRate {
	var row models.ExchangeRate
	if s.db.First(&row, 1).Error != nil || row.Rate <= 0 {
		return nil
	}
	return &row
}

// -----------------------------------------------------------------------------
// Report (read from SQLite only)
// -----------------------------------------------------------------------------

// FeedView is one feed as shown on the Veille tab.
type FeedView struct {
	Status    string         `json:"status"` // ok, error, or "" when never collected
	Error     string         `json:"error"`
	CheckedAt *time.Time     `json:"checked_at"`
	Items     []FeedItemView `json:"items"`
}

// FeedItemView is one article or post.
type FeedItemView struct {
	Title       string    `json:"title"`
	URL         string    `json:"url"`
	Source      string    `json:"source"`
	PublishedAt time.Time `json:"published_at"`
	IsNew       bool      `json:"is_new"`
}

// ChangeView is one detected page change.
type ChangeView struct {
	Name       string    `json:"name"`
	URL        string    `json:"url"`
	Group      string    `json:"group"`
	DetectedAt time.Time `json:"detected_at"`
}

// VeilleReport is everything the Veille tab shows.
type VeilleReport struct {
	CheckedAt *time.Time           `json:"checked_at"`
	Running   bool                 `json:"running"`
	Pages     []models.WatchedPage `json:"pages"`
	Changes   []ChangeView         `json:"changes"`
	Feeds     map[string]FeedView  `json:"feeds"`
	Rate      *models.ExchangeRate `json:"rate"`
}

// Report reads the last results from SQLite.
func (s *VeilleService) Report() (*VeilleReport, error) {
	report := &VeilleReport{Running: s.Running(), Feeds: map[string]FeedView{}, Rate: s.Rate()}

	if err := s.db.Order("watch_group, name").Find(&report.Pages).Error; err != nil {
		return nil, err
	}
	for _, page := range report.Pages {
		if page.CheckedAt != nil && (report.CheckedAt == nil || page.CheckedAt.After(*report.CheckedAt)) {
			at := *page.CheckedAt
			report.CheckedAt = &at
		}
	}

	var changes []models.PageChange
	if err := s.db.Preload("WatchedPage").Order("detected_at DESC").Limit(changesKept).Find(&changes).Error; err != nil {
		return nil, err
	}
	report.Changes = make([]ChangeView, 0, len(changes))
	for _, c := range changes {
		if c.WatchedPage != nil {
			report.Changes = append(report.Changes, ChangeView{Name: c.WatchedPage.Name, URL: c.WatchedPage.URL, Group: c.WatchedPage.Group, DetectedAt: c.DetectedAt})
		}
	}

	var states []models.FeedStatus
	s.db.Find(&states)
	stateOf := map[string]models.FeedStatus{}
	for _, st := range states {
		stateOf[st.Feed] = st
	}
	since := time.Now().Add(-feedMaxAge)
	for _, feed := range []string{FeedMedia, FeedSocial, models.WatchTechnology, models.WatchCommercial, models.WatchSocietal} {
		limit := topicShown
		if feed == FeedMedia || feed == FeedSocial {
			limit = newsShown
		}
		var items []models.FeedItem
		if err := s.db.Where("feed = ? AND published_at >= ?", feed, since).
			Order("published_at DESC").Limit(limit).Find(&items).Error; err != nil {
			return nil, err
		}
		view := FeedView{Items: make([]FeedItemView, 0, len(items))}
		st, known := stateOf[feed]
		if known {
			at := st.CheckedAt
			view.Status, view.Error, view.CheckedAt = st.Status, st.Error, &at
		}
		for _, item := range items {
			// Posts stored before a change of the filter are checked again.
			if feed == FeedSocial && !SocialRelevant(item.Title) {
				continue
			}
			view.Items = append(view.Items, FeedItemView{
				Title: item.Title, URL: item.URL, Source: item.Source, PublishedAt: item.PublishedAt,
				// New = found by a later collection than the first one, in the last 24 h.
				IsNew: known && item.FirstSeenAt.Sub(st.FirstCheckedAt) > time.Minute && time.Since(item.FirstSeenAt) < 24*time.Hour,
			})
		}
		report.Feeds[feed] = view
	}
	return report, nil
}

// -----------------------------------------------------------------------------
// CSV export
// -----------------------------------------------------------------------------

var watchNames = map[string]string{
	models.WatchTechnology:  "Technologique",
	models.WatchCompetition: "Concurrentielle",
	models.WatchCommercial:  "Commerciale",
	models.WatchSocietal:    "Sociétale",
	FeedMedia:               "Médias",
	FeedSocial:              "Réseaux sociaux",
}

// WriteCSV writes every observation of the last report as CSV, for a
// spreadsheet: ";" separator and a UTF-8 byte order mark (Excel in French),
// and cells starting with = + - @ are prefixed with ' so a spreadsheet does
// not run them as formulas.
func (s *VeilleService) WriteCSV(w io.Writer) error {
	report, err := s.Report()
	if err != nil {
		return err
	}
	if _, err := io.WriteString(w, utf8BOM); err != nil {
		return err
	}
	out := csv.NewWriter(w)
	out.Comma = ';'
	out.UseCRLF = true
	stamp := func(t *time.Time) string {
		if t == nil {
			return ""
		}
		return t.UTC().Format(time.RFC3339)
	}
	safe := func(cells ...string) []string {
		for i, cell := range cells {
			if strings.IndexAny(strings.TrimLeft(cell, " 	"+utf8BOM), "=+-@") == 0 {
				cells[i] = "'" + cell
			}
		}
		return cells
	}

	rows := [][]string{{"Veille", "Date du contrôle", "Date du signal", "Source", "Observation", "État", "Lien"}}
	for _, page := range report.Pages {
		state := page.Status
		if page.Error != "" {
			state += " (" + page.Error + ")"
		}
		rows = append(rows, safe(watchNames[page.Group], stamp(page.CheckedAt), stamp(page.ChangedAt), page.Name, page.Kind, state, page.URL))
	}
	for _, feed := range []string{models.WatchTechnology, models.WatchCommercial, models.WatchSocietal, FeedMedia, FeedSocial} {
		view := report.Feeds[feed]
		state := "ok"
		if view.Status == "error" {
			state = "flux indisponible, ancien résultat possible"
		}
		for _, item := range view.Items {
			published := item.PublishedAt
			rows = append(rows, safe(watchNames[feed], stamp(view.CheckedAt), stamp(&published), item.Source, item.Title, state, item.URL))
		}
	}
	if err := out.WriteAll(rows); err != nil {
		return err
	}
	return out.Error()
}
