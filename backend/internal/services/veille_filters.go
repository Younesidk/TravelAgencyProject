package services

import (
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"travelagency/internal/clients"
	"travelagency/internal/models"
)

// Editorial filter of the strategic watch: an article is kept only when its
// publisher is in this list, its title is about travel AND about Algeria, and
// it is less than 90 days old. This keeps the feeds on topic; it does not
// guarantee what the articles say.
var trustedPublishers = []string{
	"aps.dz", "voyagerdz.com", "algerie360.com", "algerie-eco.com",
	"visa-algerie.com", "tsa-algerie.com", "elwatan.com", "elwatan-dz.com",
	"geo.fr", "ouest-france.fr", "lemonde.fr", "franceinfo.fr",
	"radioalgerie.dz", "news.radioalgerie.dz", "webdo.tn", "tourmag.com",
}

const feedMaxAge = 90 * 24 * time.Hour

var (
	aboutAlgeria = regexp.MustCompile(`\b(algerie|algeriens?|algeriennes?|alger|djanet|timimoun|tassili|ghardaia|oran|tlemcen|bejaia|constantine)\b`)
	aboutTravel  = regexp.MustCompile(`\b(touris\w*|voyag\w*|sejours?|circuits?|vols?|hotels?|aeroports?|aeriens?|aeriennes?|air algerie|visa|visas|passeports?|frontieres?|randonne\w*|trek\w*|hebergement\w*)\b`)
	topicWords   = map[string]*regexp.Regexp{
		models.WatchTechnology: regexp.MustCompile(`numerique|digital|paiement|reservation|intelligence artificielle|innovation|application|plateforme`),
		models.WatchCommercial: regexp.MustCompile(`prix|tarif|vols?|hotels?|voyage|promotion|tourisme|reservation`),
		models.WatchSocietal:   regexp.MustCompile(`visa|securite|formalites|frontiere|greve|transport|passeport|conseils aux voyageurs`),
	}
	// A post is kept when it talks about travel or names an Algerian
	// destination. "Sahara" alone is not enough: the hashtag is mostly used
	// for music playlists and for the political subject of Western Sahara.
	socialWords    = regexp.MustCompile(`touris|voyag|randonn|trek|circuit|bivouac|oasis|vacances|djanet|timimoun|tassili|hoggar|tamanrasset|ghardaia|taghit|el oued|biskra`)
	socialOffTopic = regexp.MustCompile(`occidental|western ?sahara|westelijke ?sahara|playlist|spotify|belly dance`)
	// publisherSuffix splits "Title - Publisher" as Google News writes it.
	publisherSuffix = regexp.MustCompile(`\s[-–—]\s`)
	accents         = strings.NewReplacer(
		"à", "a", "â", "a", "ä", "a", "á", "a", "ç", "c", "é", "e", "è", "e", "ê", "e", "ë", "e",
		"î", "i", "ï", "i", "í", "i", "ô", "o", "ö", "o", "ó", "o", "ù", "u", "û", "u", "ü", "u", "ú", "u",
		"ÿ", "y", "œ", "oe", "æ", "ae", "’", "'",
	)
)

// fold lower-cases a text and removes French accents, so "Séjour en Algérie"
// matches "sejour" and "algerie".
func fold(text string) string {
	return accents.Replace(strings.ToLower(text))
}

func isTrustedPublisher(publisherURL string) bool {
	u, err := url.Parse(publisherURL)
	if err != nil {
		return false
	}
	host := strings.ToLower(u.Hostname())
	for _, domain := range trustedPublishers {
		if host == domain || strings.HasSuffix(host, "."+domain) {
			return true
		}
	}
	return false
}

// SelectNews keeps the articles that pass the editorial filter for a feed
// ("media" or a watch topic), newest first, without duplicates.
func SelectNews(items []clients.NewsItem, feed string, now time.Time) []clients.NewsItem {
	seen := map[string]bool{}
	var kept []clients.NewsItem
	for _, item := range items {
		if !isTrustedPublisher(item.PublisherURL) || seen[item.URL] {
			continue
		}
		age := now.Sub(item.Date)
		if age < 0 || age > feedMaxAge {
			continue
		}
		// Google News appends " - Publisher" to titles: the publisher's name
		// must not make an off-topic title look relevant.
		title := fold(publisherSuffix.Split(item.Title, 2)[0])
		if !aboutAlgeria.MatchString(title) || !aboutTravel.MatchString(title) {
			continue
		}
		if words, ok := topicWords[feed]; ok && !words.MatchString(title) {
			continue
		}
		seen[item.URL] = true
		kept = append(kept, item)
	}
	sort.SliceStable(kept, func(i, j int) bool { return kept[i].Date.After(kept[j].Date) })
	return kept
}

// SocialRelevant reports whether a public post is about travel in Algeria.
func SocialRelevant(text string) bool {
	text = fold(text)
	return socialWords.MatchString(text) && !socialOffTopic.MatchString(text)
}

// SelectSocial keeps the travel-related public posts of the last 90 days,
// newest first, without duplicates.
func SelectSocial(posts []clients.SocialPost, now time.Time) []clients.SocialPost {
	seen := map[string]bool{}
	var kept []clients.SocialPost
	for _, post := range posts {
		age := now.Sub(post.Date)
		if seen[post.URL] || age < 0 || age > feedMaxAge || !SocialRelevant(post.Text) {
			continue
		}
		seen[post.URL] = true
		kept = append(kept, post)
	}
	sort.SliceStable(kept, func(i, j int) bool { return kept[i].Date.After(kept[j].Date) })
	return kept
}
