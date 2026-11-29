package services

import (
	"bytes"
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"travelagency/internal/clients"
	"travelagency/internal/database"
	"travelagency/internal/models"
)

func TestSelectNewsAppliesTheEditorialFilter(t *testing.T) {
	now := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	item := func(title, publisher string, age time.Duration) clients.NewsItem {
		return clients.NewsItem{Title: title, URL: "https://news.google.com/" + title, PublisherURL: publisher, Date: now.Add(-age)}
	}
	items := []clients.NewsItem{
		item("Le tourisme en Algérie progresse - APS", "https://www.aps.dz", 24*time.Hour),              // kept
		item("Séjours à Djanet : la saison démarre - TSA", "https://www.tsa-algerie.com", 48*time.Hour), // kept, accents folded
		item("Le tourisme en Algérie progresse - Blog", "https://unknown-blog.com", time.Hour),          // publisher not trusted
		item("Football : l'Algérie gagne - APS", "https://www.aps.dz", time.Hour),                       // not about travel
		item("Tourisme en Tunisie - APS", "https://www.aps.dz", time.Hour),                              // not about Algeria
		item("Voyage en Algérie, archives - APS", "https://www.aps.dz", 100*24*time.Hour),               // older than 90 days
		item("Algérie : le match de ce soir - Le tourisme algérien", "https://www.aps.dz", time.Hour),   // travel word only in the publisher part
	}

	got := SelectNews(items, FeedMedia, now)
	if len(got) != 2 || !strings.HasPrefix(got[0].Title, "Le tourisme") || !strings.HasPrefix(got[1].Title, "Séjours") {
		titles := []string{}
		for _, g := range got {
			titles = append(titles, g.Title)
		}
		t.Fatalf("kept %q", titles)
	}

	// A topic feed also needs a word of its topic.
	societal := SelectNews([]clients.NewsItem{
		item("Algérie : nouvelles règles de visa pour les touristes - APS", "https://www.aps.dz", time.Hour),
		item("Algérie : le tourisme saharien en hausse - APS", "https://www.aps.dz", time.Hour),
	}, models.WatchSocietal, now)
	if len(societal) != 1 || !strings.Contains(societal[0].Title, "visa") {
		t.Fatalf("societal feed kept %+v", societal)
	}
}

func TestSelectSocialKeepsRecentTravelPosts(t *testing.T) {
	now := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	posts := []clients.SocialPost{
		{Text: "Voyage à Djanet, magnifique", URL: "https://mastodon.social/1", Date: now.Add(-time.Hour)},
		{Text: "Voyage à Djanet, magnifique", URL: "https://mastodon.social/1", Date: now.Add(-time.Hour)},               // duplicate
		{Text: "Match ce soir", URL: "https://mastodon.social/2", Date: now.Add(-time.Hour)},                             // off topic
		{Text: "Randonnée à Djanet", URL: "https://mastodon.social/3", Date: now.Add(-200 * 24 * time.Hour)},             // too old
		{Text: "#SAHARA Desert Nights playlist on Spotify", URL: "https://mastodon.social/4", Date: now.Add(-time.Hour)}, // music
		{Text: "Voyage : tensions sur le #WesternSahara", URL: "https://mastodon.social/5", Date: now.Add(-time.Hour)},   // politics
	}
	if got := SelectSocial(posts, now); len(got) != 1 {
		t.Fatalf("kept %+v, want 1 post", got)
	}
}

func newWatchService(t *testing.T) *VeilleService {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "watch.db"))
	if err != nil {
		t.Fatal(err)
	}
	// Windows cannot delete the temporary folder while the file is open.
	t.Cleanup(func() {
		if sqlDB, err := db.DB(); err == nil {
			sqlDB.Close()
		}
	})
	s, err := NewVeilleService(db, nil, nil, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// A page is "new" at its first check, "unchanged" while its text stays the
// same, "changed" (with a recorded change) when it differs, and a failed
// check keeps the last good fingerprint.
func TestRecordPageDetectsChanges(t *testing.T) {
	s := newWatchService(t)
	var page models.WatchedPage
	if err := s.db.First(&page).Error; err != nil {
		t.Fatal(err)
	}
	reload := func() {
		if err := s.db.First(&page, page.ID).Error; err != nil {
			t.Fatal(err)
		}
	}

	steps := []struct {
		hash string
		err  error
		want string
	}{
		{"aaa", nil, models.PageNew},
		{"aaa", nil, models.PageUnchanged},
		{"", &clients.HTTPStatusError{Status: 403}, models.PageError},
		{"aaa", nil, models.PageUnchanged}, // compared with the fingerprint before the failure
		{"bbb", nil, models.PageChanged},
	}
	for i, step := range steps {
		if got := s.recordPage(&page, step.hash, step.err); got != step.want {
			t.Fatalf("step %d: status %q, want %q", i, got, step.want)
		}
		reload()
	}
	if page.Hash != "bbb" || page.ChangedAt == nil {
		t.Fatalf("page after the change: %+v", page)
	}
	var changes int64
	s.db.Model(&models.PageChange{}).Count(&changes)
	if changes != 1 {
		t.Fatalf("%d changes recorded, want 1", changes)
	}
	if got := pageFailure(&clients.HTTPStatusError{Status: 403}); got != "HTTP 403" {
		t.Fatalf("failure reason %q", got)
	}
	if got := pageFailure(errors.New("Page watcher timed out (x)")); got != "timeout" {
		t.Fatalf("failure reason %q", got)
	}
}

// An article stored by the first collection is not "new"; one found later is.
// A feed that fails keeps the items it had.
func TestFeedItemsNewAndKeptOnFailure(t *testing.T) {
	s := newWatchService(t)
	now := time.Now()
	first := []models.FeedItem{{Feed: FeedMedia, URL: "https://a", Title: "A", PublishedAt: now.Add(-time.Hour)}}
	if !s.saveFeed(FeedMedia, first, nil) {
		t.Fatal("first collection failed")
	}
	s.db.Model(&models.FeedStatus{}).Where("feed = ?", FeedMedia).Update("first_checked_at", now.Add(-2*time.Hour))

	second := []models.FeedItem{
		{Feed: FeedMedia, URL: "https://a", Title: "A", PublishedAt: now.Add(-time.Hour)},
		{Feed: FeedMedia, URL: "https://b", Title: "B", PublishedAt: now},
	}
	s.db.Model(&models.FeedItem{}).Where("url = ?", "https://a").Update("first_seen_at", now.Add(-2*time.Hour))
	s.saveFeed(FeedMedia, second, nil)
	if s.saveFeed(FeedMedia, nil, errors.New("down")) {
		t.Fatal("a failed collection was reported as ok")
	}

	report, err := s.Report()
	if err != nil {
		t.Fatal(err)
	}
	media := report.Feeds[FeedMedia]
	if media.Status != "error" || len(media.Items) != 2 {
		t.Fatalf("media feed %+v", media)
	}
	isNew := map[string]bool{}
	for _, item := range media.Items {
		isNew[item.URL] = item.IsNew
	}
	if isNew["https://a"] || !isNew["https://b"] {
		t.Fatalf("new flags %v, want only b new", isNew)
	}
}

// The CSV opens in a French Excel and cannot carry formulas.
func TestWriteCSV(t *testing.T) {
	s := newWatchService(t)
	s.saveFeed(models.WatchSocietal, []models.FeedItem{{Feed: models.WatchSocietal, URL: "https://x", Title: "=HYPERLINK(1)", Source: "APS", PublishedAt: time.Now()}}, nil)

	var out bytes.Buffer
	if err := s.WriteCSV(&out); err != nil {
		t.Fatal(err)
	}
	text := out.String()
	if !strings.HasPrefix(text, utf8BOM+"Veille;Date du contrôle;") {
		t.Fatalf("header: %q", text[:60])
	}
	if !strings.Contains(text, "'=HYPERLINK(1)") || strings.Contains(text, ";=HYPERLINK") {
		t.Fatal("a formula was not neutralised")
	}
	if !strings.Contains(text, "Sociétale;") || strings.Count(text, "\r\n") < len(WatchSources)+2 {
		t.Fatalf("missing rows:\n%s", text)
	}
}

// Only one run at a time.
func TestRunRefusesAConcurrentRun(t *testing.T) {
	s := newWatchService(t)
	s.running.Lock()
	defer s.running.Unlock()
	if _, err := s.Run(context.Background()); !errors.Is(err, ErrWatchRunning) {
		t.Fatalf("got %v, want ErrWatchRunning", err)
	}
}
