package clients

import (
	"strings"
	"testing"
	"time"
)

// The Bank of Algeria table: a date row, then "currency, rate" pairs. The
// EUR rate is the cell after "EUR", not the first number of the row (USD).
func TestParseEURRate(t *testing.T) {
	page := []byte(`<html><body><table>
		<tr><th></th><th>27-11-2026</th></tr>
		<tr><td>USD</td><td>137.0489</td><td>EUR</td><td>150.3564</td><td>GBP</td><td>179.9015</td></tr>
	</table></body></html>`)
	now := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)

	got, err := ParseEURRate(page, now)
	if err != nil {
		t.Fatal(err)
	}
	if got.Rate != 150.3564 || got.Date != "2026-11-27" {
		t.Fatalf("got %+v, want 150.3564 on 2026-11-27", got)
	}
}

func TestParseEURRateRefusesMisreadings(t *testing.T) {
	now := time.Date(2026, 11, 29, 12, 0, 0, 0, time.UTC)
	cases := map[string]string{
		"future date":  `<table><tr><td>30-12-2026</td></tr><tr><td>EUR</td><td>150.1</td></tr></table>`,
		"out of range": `<table><tr><td>27-11-2026</td></tr><tr><td>EUR</td><td>15.1</td></tr></table>`,
		"no date":      `<table><tr><td>EUR</td><td>150.1</td></tr></table>`,
		"no EUR":       `<table><tr><td>27-11-2026</td></tr><tr><td>USD</td><td>137.1</td></tr></table>`,
	}
	for name, page := range cases {
		if got, err := ParseEURRate([]byte(page), now); err == nil {
			t.Errorf("%s: got %+v, want an error", name, got)
		}
	}
}

func TestParseNewsRSS(t *testing.T) {
	feed := []byte(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
		<item><title>Tourisme : l'Algérie attire - APS</title><link>https://news.google.com/a</link>
			<pubDate>Fri, 27 Nov 2026 08:00:00 GMT</pubDate><source url="https://www.aps.dz">APS</source></item>
		<item><title>No link</title><pubDate>Fri, 27 Nov 2026 08:00:00 GMT</pubDate></item>
		<item><title>Plain http</title><link>http://example.com/x</link><pubDate>Fri, 27 Nov 2026 08:00:00 GMT</pubDate></item>
		<item><title>Bad date</title><link>https://news.google.com/b</link><pubDate>yesterday</pubDate></item>
	</channel></rss>`)

	items, err := ParseNewsRSS(feed)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 {
		t.Fatalf("got %d items, want 1: %+v", len(items), items)
	}
	item := items[0]
	if item.Source != "APS" || item.PublisherURL != "https://www.aps.dz" || item.Date.Day() != 27 {
		t.Fatalf("unexpected item %+v", item)
	}
}

// The fingerprint ignores scripts, styles and comments: only readable text counts.
func TestVisibleTextIgnoresScriptsAndMarkup(t *testing.T) {
	a := VisibleText(`<html><script>var t = 1;</script><style>p{}</style><!-- x --><p>Circuit  Djanet</p> <b>7 jours</b></html>`)
	b := VisibleText(`<html><script>var t = 2;</script><p>Circuit Djanet</p><b>7 jours</b></html>`)
	if a != b || a != "Circuit Djanet 7 jours" {
		t.Fatalf("got %q and %q, want the same readable text", a, b)
	}
	if strings.Contains(a, "var") {
		t.Fatal("script content leaked into the text")
	}
}
