package clients

// Tavily client: web search (POST https://api.tavily.com/search), key TAVILY_API_KEY.
//
//	FindHotelWebsite  hotel name + city       -> the hotel's official website URL
//	SearchEvents      city + month + year     -> web pages about local events
//
// Tavily returns search results (title, URL, extract). Nothing here generates
// text: an event is a real page found on the web, kept with its source URL.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	tavilyAPIName  = "Tavily Search"
	tavilyFile     = "tavily_client.go"
	tavilyEndpoint = "https://api.tavily.com/search"
)

// TavilyResult is one search hit.
type TavilyResult struct {
	Title   string  `json:"title"`
	URL     string  `json:"url"`
	Content string  `json:"content"`
	Score   float64 `json:"score"`
}

// TavilyClient talks to api.tavily.com.
type TavilyClient struct {
	apiKey string
	http   *http.Client
	rec    Recorder
}

// NewTavilyClient builds the client. An empty key is allowed: every method
// then returns a MissingKeyError.
func NewTavilyClient(apiKey string, rec Recorder) *TavilyClient {
	return &TavilyClient{
		apiKey: apiKey,
		http:   &http.Client{Timeout: 20 * time.Second},
		rec:    rec,
	}
}

// Configured reports whether an API key is set.
func (c *TavilyClient) Configured() bool { return c.apiKey != "" }

type tavilyRequest struct {
	Query          string   `json:"query"`
	SearchDepth    string   `json:"search_depth"`
	MaxResults     int      `json:"max_results"`
	IncludeAnswer  bool     `json:"include_answer"`
	ExcludeDomains []string `json:"exclude_domains,omitempty"`
}

type tavilyResponse struct {
	Results []TavilyResult `json:"results"`
}

// Search runs one query. excludeDomains removes whole sites from the results.
func (c *TavilyClient) Search(ctx context.Context, query string, maxResults int, excludeDomains []string) ([]TavilyResult, error) {
	if !c.Configured() {
		return nil, &MissingKeyError{API: tavilyAPIName, EnvVar: "TAVILY_API_KEY"}
	}

	payload, err := json.Marshal(tavilyRequest{
		Query:          query,
		SearchDepth:    "basic",
		MaxResults:     maxResults,
		IncludeAnswer:  false,
		ExcludeDomains: excludeDomains,
	})
	if err != nil {
		return nil, fmt.Errorf("Tavily: encode request: %w", err)
	}

	req, err := http.NewRequest(http.MethodPost, tavilyEndpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("Tavily: build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.apiKey)

	body, _, err := doRequest(ctx, c.http, req, c.rec, callSpec{
		api:      tavilyAPIName,
		file:     tavilyFile,
		endpoint: tavilyEndpoint,
		params:   fmt.Sprintf("query=%q max_results=%d search_depth=basic", query, maxResults),
	})
	if err != nil {
		return nil, err
	}

	var parsed tavilyResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, fmt.Errorf("Tavily: unexpected response format: %w", err)
	}
	return parsed.Results, nil
}

// FindHotelWebsite searches for a hotel's own website. Booking platforms,
// review sites and social networks are excluded from the search, and any
// that still slip through are skipped. It returns "" when nothing suitable
// is found.
func (c *TavilyClient) FindHotelWebsite(ctx context.Context, hotelName, city, country string) (string, error) {
	query := strings.TrimSpace(fmt.Sprintf("%s hotel %s %s official website", hotelName, city, country))
	results, err := c.Search(ctx, query, 5, NonOfficialDomains)
	if err != nil {
		return "", err
	}
	for _, r := range results {
		u, err := url.Parse(r.URL)
		if err != nil || u.Hostname() == "" || IsNonOfficialHost(u.Hostname()) {
			continue
		}
		// Keep the site root: contact details are usually on the home page.
		return u.Scheme + "://" + u.Host + "/", nil
	}
	return "", nil
}

// SearchEvents looks for events (festivals, concerts, exhibitions) taking
// place in a city during one month.
func (c *TavilyClient) SearchEvents(ctx context.Context, city, country string, month time.Month, year int) ([]TavilyResult, error) {
	query := strings.TrimSpace(fmt.Sprintf("events festivals concerts exhibitions in %s %s %s %d", city, country, month, year))
	return c.Search(ctx, query, 8, nil)
}
