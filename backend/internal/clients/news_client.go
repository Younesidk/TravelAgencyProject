package clients

// Google News client: the public RSS search feed of Google Actualités. No key,
// no account.
//
//	Search  free-text query -> articles (title, link, publisher, date)
//
// Used by the strategic-watch page (tourism news about Algeria, one query per
// watch topic) and by the trip search, which looks for the local events of
// the travel month in the news.

import (
	"context"
	"encoding/xml"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	newsAPIName  = "Google News RSS"
	newsFile     = "news_client.go"
	newsEndpoint = "https://news.google.com/rss/search"
)

// NewsItem is one article of the feed.
type NewsItem struct {
	Title        string    `json:"title"`
	URL          string    `json:"url"`
	Source       string    `json:"source"`
	PublisherURL string    `json:"publisher_url"`
	Date         time.Time `json:"date"`
}

// NewsClient reads news.google.com/rss/search.
type NewsClient struct {
	http *http.Client
	rec  Recorder
}

// NewNewsClient builds the client.
func NewNewsClient(rec Recorder) *NewsClient {
	return &NewsClient{http: &http.Client{Timeout: 15 * time.Second}, rec: rec}
}

type rssFeed struct {
	Channel struct {
		Items []struct {
			Title   string `xml:"title"`
			Link    string `xml:"link"`
			PubDate string `xml:"pubDate"`
			Source  struct {
				Name string `xml:",chardata"`
				URL  string `xml:"url,attr"`
			} `xml:"source"`
		} `xml:"item"`
	} `xml:"channel"`
}

// Search returns the articles Google News lists for query, in French, as seen
// from Algeria. Items without a title, an https link or a valid date are dropped.
func (c *NewsClient) Search(ctx context.Context, query string) ([]NewsItem, error) {
	params := url.Values{"q": {query}, "hl": {"fr"}, "gl": {"DZ"}, "ceid": {"DZ:fr"}}
	req, err := http.NewRequest(http.MethodGet, newsEndpoint+"?"+params.Encode(), nil)
	if err != nil {
		return nil, fmt.Errorf("Google News: build request: %w", err)
	}
	req.Header.Set("Accept", "application/rss+xml, application/xml")

	body, _, err := doRequest(ctx, c.http, req, c.rec, callSpec{
		api:      newsAPIName,
		file:     newsFile,
		endpoint: newsEndpoint,
		params:   fmt.Sprintf("q=%q hl=fr gl=DZ", query),
	})
	if err != nil {
		return nil, err
	}
	return ParseNewsRSS(body)
}

// ParseNewsRSS reads an RSS 2.0 document as returned by Google News.
func ParseNewsRSS(body []byte) ([]NewsItem, error) {
	var feed rssFeed
	if err := xml.Unmarshal(body, &feed); err != nil {
		return nil, fmt.Errorf("Google News: invalid RSS feed: %w", err)
	}
	items := make([]NewsItem, 0, len(feed.Channel.Items))
	for _, raw := range feed.Channel.Items {
		date, err := time.Parse(time.RFC1123, strings.TrimSpace(raw.PubDate))
		if err != nil {
			date, err = time.Parse(time.RFC1123Z, strings.TrimSpace(raw.PubDate))
		}
		link := httpsURL(raw.Link)
		title := strings.Join(strings.Fields(raw.Title), " ")
		if err != nil || link == "" || title == "" {
			continue
		}
		source := strings.TrimSpace(raw.Source.Name)
		if source == "" {
			source = "Google Actualités"
		}
		items = append(items, NewsItem{
			Title:        title,
			URL:          link,
			Source:       source,
			PublisherURL: httpsURL(raw.Source.URL),
			Date:         date.UTC(),
		})
	}
	return items, nil
}

// httpsURL returns raw when it is an absolute https URL, "" otherwise.
func httpsURL(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return ""
	}
	return u.String()
}
