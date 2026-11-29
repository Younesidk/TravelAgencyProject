package clients

// Mastodon client: the public hashtag timeline of mastodon.social. No key,
// no account (public posts only).
//
//	TagTimeline  hashtag -> recent public posts (text, link, author, date)
//
// Used by the strategic-watch page for the "social networks" feed.

import (
	"context"
	"fmt"
	"html"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const (
	mastodonAPIName = "Mastodon"
	mastodonFile    = "mastodon_client.go"
	mastodonBase    = "https://mastodon.social/api/v1/timelines/tag/"
)

// SocialPost is one public post.
type SocialPost struct {
	Text   string    `json:"text"`
	URL    string    `json:"url"`
	Author string    `json:"author"`
	Date   time.Time `json:"date"`
}

// MastodonClient reads mastodon.social.
type MastodonClient struct {
	http *http.Client
	rec  Recorder
}

// NewMastodonClient builds the client.
func NewMastodonClient(rec Recorder) *MastodonClient {
	return &MastodonClient{http: &http.Client{Timeout: 15 * time.Second}, rec: rec}
}

type mastodonStatus struct {
	URL       string    `json:"url"`
	Content   string    `json:"content"`
	CreatedAt time.Time `json:"created_at"`
	Account   struct {
		DisplayName string `json:"display_name"`
		Acct        string `json:"acct"`
	} `json:"account"`
}

var htmlTag = regexp.MustCompile(`<[^>]*>`)

// TagTimeline returns up to 40 recent public posts carrying #tag.
func (c *MastodonClient) TagTimeline(ctx context.Context, tag string) ([]SocialPost, error) {
	endpoint := mastodonBase + url.PathEscape(tag)
	var statuses []mastodonStatus
	err := getJSON(ctx, c.http, c.rec, callSpec{
		api:      mastodonAPIName,
		file:     mastodonFile,
		endpoint: endpoint,
		params:   fmt.Sprintf("tag=%s limit=40", tag),
	}, endpoint+"?limit=40", &statuses)
	if err != nil {
		return nil, err
	}

	posts := make([]SocialPost, 0, len(statuses))
	for _, s := range statuses {
		text := strings.Join(strings.Fields(html.UnescapeString(htmlTag.ReplaceAllString(s.Content, " "))), " ")
		link := httpsURL(s.URL)
		if text == "" || link == "" || s.CreatedAt.IsZero() {
			continue
		}
		author := strings.TrimSpace(s.Account.DisplayName)
		if author == "" {
			author = s.Account.Acct
		}
		if r := []rune(text); len(r) > 240 {
			text = string(r[:240]) + "…"
		}
		posts = append(posts, SocialPost{Text: text, URL: link, Author: author, Date: s.CreatedAt.UTC()})
	}
	return posts, nil
}
