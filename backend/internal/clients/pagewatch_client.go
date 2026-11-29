package clients

// Page watcher: downloads a public web page and computes the SHA-256 of its
// visible text. No API, no key. Comparing the fingerprint with the one of the
// previous check tells whether the page changed (strategic watch).
//
//	Fingerprint  page URL -> SHA-256 of the text, text length
//
// Scripts, styles, SVG and comments are removed before hashing, so a page
// "changes" only when its readable content does.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const (
	pageWatchAPIName = "Page watcher"
	pageWatchFile    = "pagewatch_client.go"
	pageWatchAgent   = "TravelAgencyStudentProject/1.0 (university coursework; strategic watch of public pages)"
)

// ErrPageTooShort is returned for a page whose text is almost empty (usually
// a bot-protection page): its fingerprint would be meaningless.
var ErrPageTooShort = errors.New("page content too short")

// PageWatchClient fetches public pages.
type PageWatchClient struct {
	http *http.Client
	rec  Recorder
}

// NewPageWatchClient builds the client.
func NewPageWatchClient(rec Recorder) *PageWatchClient {
	return &PageWatchClient{http: &http.Client{Timeout: 15 * time.Second}, rec: rec}
}

// Fingerprint returns the SHA-256 (hex) of the page's visible text.
func (c *PageWatchClient) Fingerprint(ctx context.Context, pageURL string) (string, error) {
	u, err := url.Parse(pageURL)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return "", fmt.Errorf("Page watcher: %q is not an https URL", pageURL)
	}
	req, err := http.NewRequest(http.MethodGet, pageURL, nil)
	if err != nil {
		return "", fmt.Errorf("Page watcher: build request: %w", err)
	}
	req.Header.Set("User-Agent", pageWatchAgent)
	req.Header.Set("Accept", "text/html")

	body, _, err := doRequest(ctx, c.http, req, c.rec, callSpec{
		api:      pageWatchAPIName,
		file:     pageWatchFile,
		endpoint: u.Scheme + "://" + u.Host + u.Path,
		params:   "page=" + u.Host,
		maxBytes: 4 << 20,
	})
	if err != nil {
		return "", err
	}
	text := VisibleText(string(body))
	if len(text) < 80 {
		return "", ErrPageTooShort
	}
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:]), nil
}

var (
	htmlComment = regexp.MustCompile(`(?s)<!--.*?-->`)
	hiddenBlock = regexp.MustCompile(`(?is)<(script|style|svg|noscript)\b[^>]*>.*?</(script|style|svg|noscript)\s*>`)
	anyTag      = regexp.MustCompile(`<[^>]+>`)
	entity      = regexp.MustCompile(`(?i)&(nbsp|amp|quot|apos|lt|gt);`)
)

// VisibleText reduces an HTML page to its readable text, spaces normalised.
func VisibleText(page string) string {
	page = htmlComment.ReplaceAllString(page, " ")
	page = hiddenBlock.ReplaceAllString(page, " ")
	page = anyTag.ReplaceAllString(page, " ")
	page = entity.ReplaceAllString(page, " ")
	return strings.Join(strings.Fields(page), " ")
}
