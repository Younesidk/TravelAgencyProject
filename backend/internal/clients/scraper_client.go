package clients

// Scraper client: a plain Go HTML scraper built on goquery. No API, no key.
//
//	ScrapeHotelSite  hotel website URL -> e-mail, phone, meta description, og:image
//
// Safety rules
//   - strict 5 s timeout for the whole request;
//   - an honest User-Agent that identifies the project;
//   - only http/https, only HTML, at most 2 MiB read;
//   - booking platforms, review sites and social networks are never fetched
//     (NonOfficialDomains), including when a site redirects to one;
//   - private and loopback addresses are refused, so a stored URL cannot be
//     used to make the server call machines on its own network;
//   - any failure is returned as an error: the caller keeps the hotel as is.

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/PuerkitoBio/goquery"
)

const (
	scraperAPIName   = "HTML Scraper (goquery)"
	scraperFile      = "scraper_client.go"
	scraperTimeout   = 5 * time.Second
	scraperMaxBytes  = 2 << 20
	scraperUserAgent = "Mozilla/5.0 (compatible; TravelAgencyStudentBot/1.0; university coursework; reads public contact details)"
)

// NonOfficialDomains are sites that describe hotels without being the hotel:
// booking platforms, aggregators, review sites, social networks. Tavily is
// told to exclude them and the scraper refuses to fetch them.
var NonOfficialDomains = []string{
	"booking.com", "expedia.com", "hotels.com", "agoda.com", "trivago.com",
	"kayak.com", "tripadvisor.com", "tripadvisor.fr", "airbnb.com", "trip.com",
	"priceline.com", "orbitz.com", "hostelworld.com", "hrs.com", "momondo.com",
	"skyscanner.net", "lastminute.com", "yelp.com", "google.com", "wikipedia.org",
	"facebook.com", "instagram.com", "twitter.com", "x.com", "linkedin.com",
	"youtube.com", "tiktok.com", "pinterest.com",
}

var (
	emailPattern = regexp.MustCompile(`[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}`)
	phonePattern = regexp.MustCompile(`\+\d[\d\s().\-]{7,17}\d`)
)

// IsNonOfficialHost reports whether host is (a subdomain of) one of the
// NonOfficialDomains.
func IsNonOfficialHost(host string) bool {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	for _, blocked := range NonOfficialDomains {
		if host == blocked || strings.HasSuffix(host, "."+blocked) {
			return true
		}
	}
	return false
}

// ScrapeResult is what could be read from a hotel's home page. Fields that
// were not found are empty.
type ScrapeResult struct {
	URL         string `json:"url"`
	Title       string `json:"title"`
	Email       string `json:"email"`
	Phone       string `json:"phone"`
	Description string `json:"description"`
	ImageURL    string `json:"image_url"`
}

// ScraperClient fetches and parses one web page at a time.
type ScraperClient struct {
	http *http.Client
	rec  Recorder
}

// NewScraperClient builds the scraper with its 5 s timeout and its redirect policy.
func NewScraperClient(rec Recorder) *ScraperClient {
	return &ScraperClient{
		http: &http.Client{
			Timeout: scraperTimeout,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 5 {
					return errors.New("too many redirects")
				}
				return checkScrapeTarget(req.URL)
			},
		},
		rec: rec,
	}
}

// ScrapeHotelSite downloads the page at rawURL and extracts contact details.
func (c *ScraperClient) ScrapeHotelSite(ctx context.Context, rawURL string) (*ScrapeResult, error) {
	target, err := normalizeURL(rawURL)
	if err != nil {
		return nil, err
	}
	if err := checkScrapeTarget(target); err != nil {
		return nil, err
	}

	req, err := http.NewRequest(http.MethodGet, target.String(), nil)
	if err != nil {
		return nil, fmt.Errorf("scraper: build request: %w", err)
	}
	req.Header.Set("User-Agent", scraperUserAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml")
	req.Header.Set("Accept-Language", "en,fr;q=0.8")

	body, _, err := doRequest(ctx, c.http, req, c.rec, callSpec{
		api:      scraperAPIName,
		file:     scraperFile,
		endpoint: target.Scheme + "://" + target.Host + target.Path,
		params:   "extract=email,phone,meta description,og:image timeout=5s",
		maxBytes: scraperMaxBytes,
	})
	if err != nil {
		return nil, err
	}

	doc, err := goquery.NewDocumentFromReader(bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("scraper: %s did not return readable HTML", target.Host)
	}

	result := &ScrapeResult{
		URL:         target.String(),
		Title:       cleanText(doc.Find("title").First().Text(), 200),
		Description: extractDescription(doc),
		ImageURL:    extractImage(doc, target),
		Email:       extractEmail(doc),
		Phone:       extractPhone(doc),
	}
	if result.Title == "" && result.Description == "" && result.Email == "" && result.Phone == "" && result.ImageURL == "" {
		return nil, fmt.Errorf("scraper: nothing usable found on %s (the page may be rendered by JavaScript)", target.Host)
	}
	return result, nil
}

func normalizeURL(rawURL string) (*url.URL, error) {
	rawURL = strings.TrimSpace(rawURL)
	if rawURL == "" {
		return nil, errors.New("scraper: the hotel has no website to read")
	}
	if !strings.Contains(rawURL, "://") {
		rawURL = "https://" + rawURL
	}
	u, err := url.Parse(rawURL)
	if err != nil || u.Hostname() == "" {
		return nil, fmt.Errorf("scraper: %q is not a valid website address", rawURL)
	}
	return u, nil
}

// checkScrapeTarget enforces the "what may be fetched" rules on a URL. It is
// applied to the first URL and to every redirect.
func checkScrapeTarget(u *url.URL) error {
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("scraper: only http and https pages are read (got %q)", u.Scheme)
	}
	host := u.Hostname()
	if IsNonOfficialHost(host) {
		return fmt.Errorf("scraper: %s is a booking platform or social network, not an official hotel site; it is never scraped", host)
	}
	if host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return fmt.Errorf("scraper: %s is not a public website", host)
	}
	ips, err := net.LookupIP(host)
	if err != nil {
		return fmt.Errorf("scraper: cannot resolve %s", host)
	}
	for _, ip := range ips {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsUnspecified() {
			return fmt.Errorf("scraper: %s is not a public website", host)
		}
	}
	return nil
}

func extractDescription(doc *goquery.Document) string {
	for _, selector := range []string{
		`meta[name="description"]`,
		`meta[property="og:description"]`,
		`meta[name="twitter:description"]`,
	} {
		if content, ok := doc.Find(selector).First().Attr("content"); ok {
			if text := cleanText(content, 600); text != "" {
				return text
			}
		}
	}
	return ""
}

func extractImage(doc *goquery.Document, base *url.URL) string {
	for _, selector := range []string{`meta[property="og:image"]`, `meta[name="twitter:image"]`} {
		content, ok := doc.Find(selector).First().Attr("content")
		if !ok || strings.TrimSpace(content) == "" {
			continue
		}
		ref, err := url.Parse(strings.TrimSpace(content))
		if err != nil {
			continue
		}
		abs := base.ResolveReference(ref)
		if abs.Scheme == "http" || abs.Scheme == "https" {
			return abs.String()
		}
	}
	return ""
}

// extractEmail prefers explicit mailto: links, then falls back to a pattern
// search in the visible text.
func extractEmail(doc *goquery.Document) string {
	found := ""
	doc.Find(`a[href^="mailto:"]`).EachWithBreak(func(_ int, s *goquery.Selection) bool {
		href, _ := s.Attr("href")
		addr := strings.TrimPrefix(href, "mailto:")
		if i := strings.IndexAny(addr, "?&"); i >= 0 {
			addr = addr[:i]
		}
		if decoded, err := url.QueryUnescape(addr); err == nil {
			addr = decoded
		}
		addr = strings.TrimSpace(addr)
		if isPlausibleEmail(addr) {
			found = addr
			return false
		}
		return true
	})
	if found != "" {
		return found
	}
	for _, candidate := range emailPattern.FindAllString(doc.Find("body").Text(), 20) {
		if isPlausibleEmail(candidate) {
			return candidate
		}
	}
	return ""
}

func isPlausibleEmail(addr string) bool {
	if !emailPattern.MatchString(addr) || len(addr) > 120 {
		return false
	}
	lower := strings.ToLower(addr)
	// Image names such as "logo@2x.png" and tracking addresses look like e-mails.
	for _, suffix := range []string{".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".css", ".js"} {
		if strings.HasSuffix(lower, suffix) {
			return false
		}
	}
	for _, noise := range []string{"sentry", "wixpress", "example.com", "example.org", "yourdomain", "domain.com"} {
		if strings.Contains(lower, noise) {
			return false
		}
	}
	return true
}

// extractPhone prefers explicit tel: links, then falls back to international
// numbers ("+33 1 23 45 67 89") found in the visible text.
func extractPhone(doc *goquery.Document) string {
	found := ""
	doc.Find(`a[href^="tel:"]`).EachWithBreak(func(_ int, s *goquery.Selection) bool {
		href, _ := s.Attr("href")
		number := strings.TrimPrefix(href, "tel:")
		if decoded, err := url.QueryUnescape(number); err == nil {
			number = decoded
		}
		number = strings.TrimSpace(number)
		if countDigits(number) >= 8 && len(number) <= 30 {
			found = number
			return false
		}
		return true
	})
	if found != "" {
		return found
	}
	if match := phonePattern.FindString(doc.Find("body").Text()); match != "" {
		return strings.Join(strings.Fields(match), " ")
	}
	return ""
}

func countDigits(s string) int {
	n := 0
	for _, r := range s {
		if r >= '0' && r <= '9' {
			n++
		}
	}
	return n
}

// cleanText collapses whitespace and cuts the text to max runes.
func cleanText(s string, max int) string {
	s = strings.Join(strings.Fields(s), " ")
	runes := []rune(s)
	if len(runes) > max {
		return strings.TrimSpace(string(runes[:max])) + "..."
	}
	return s
}
